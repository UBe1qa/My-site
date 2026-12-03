import { describe, expect, it } from 'vitest';
import { analyzePlies, plannedSearches } from '../analyze';
import { parsePgnToGame, SAMPLE_OPERA_PGN } from '../pgn';
import { createSearchPool } from '../pool';
import type { PositionEval } from '../../types/chess';
import recorded from './fixtures/opera-depth10.json';

const table = recorded as unknown as Record<string, Array<[number | null, number | null, string]>>;
function answer(fen: string, depth: number, multiPv: number): PositionEval {
  const r = table[`${fen}|${depth}|${multiPv}`];
  if (!r) throw new Error(`no recorded answer for ${fen} (depth ${depth}, ${multiPv} lines)`);
  const lines = r.map(([c, m, pv], i) => ({ multipv: i + 1, depth, score: { cp: c, mate: m }, pv: pv.split(' '), pvSan: [] }));
  return { depth, score: lines[0].score, bestMove: lines[0].pv[0], bestMoveSan: null, pv: lines[0].pv, pvSan: [], lines };
}
const later = <T>(ms: number, make: () => T) => new Promise<T>((res, rej) => setTimeout(() => { try { res(make()); } catch (e) { rej(e); } }, ms));
const game = parsePgnToGame(SAMPLE_OPERA_PGN);

describe('several engines sharing one analysis', () => {
  it('gives the same verdicts as one engine, with the searches spread over all of them', async () => {
    const alone = await analyzePlies({ plies: game.plies, depth: 10, evaluate: async (f, d, m) => answer(f, d, m) });

    const pool = createSearchPool(plannedSearches(game.plies, 10));
    const done = [0, 0, 0];
    let running = 0;
    let most = 0;
    [3, 1, 2].forEach((ms, w) =>
      pool.addWorker(async (f, d, m) => {
        most = Math.max(most, ++running);
        const ev = await later(ms, () => answer(f, d, m));
        running--;
        done[w]++;
        return ev;
      })
    );
    const order: number[] = [];
    const shared = await analyzePlies({
      plies: game.plies,
      depth: 10,
      evaluate: pool.evaluate,
      onMoveAnalyzed: (a) => order.push(a.ply),
    });
    pool.close();

    expect(shared.moveAnalyses).toEqual(alone.moveAnalyses);
    expect(shared.positionEvals).toEqual(alone.positionEvals);
    expect(order).toEqual(game.plies.slice(1).map((p) => p.ply));
    expect(most).toBe(3);
    expect(done.every((n) => n > 3)).toBe(true);
  });

  it('lets an unplanned search jump the queue and searches a position only once', async () => {
    const pool = createSearchPool([1, 2, 3, 4].map((n) => ({ fen: `p${n}`, depth: 10, multiPv: 2 })));
    const seen: string[] = [];
    const ev = {} as PositionEval;
    const first = pool.evaluate('p1', 10, 2);
    const extra = pool.evaluate('x', 12, 1);
    pool.addWorker(async (f) => later(1, () => (seen.push(f), ev)));
    await Promise.all([first, extra, pool.evaluate('p4', 10, 2)]);
    expect(await pool.evaluate('p1', 10, 2)).toBe(ev);
    pool.close();
    expect(seen.slice(0, 2)).toEqual(['x', 'p4']);
    expect(seen.filter((f) => f === 'p1')).toHaveLength(1);
  });

  it("hands a broken engine's search to the others, and fails only when none is left", async () => {
    const pool = createSearchPool([1, 2, 3].map((n) => ({ fen: `p${n}`, depth: 10, multiPv: 2 })));
    const ev = {} as PositionEval;
    const good: string[] = [];
    pool.addWorker(async () => { throw new Error('engine crashed'); });
    pool.addWorker(async (f) => later(1, () => (good.push(f), ev)));
    await Promise.all([1, 2, 3].map((n) => pool.evaluate(`p${n}`, 10, 2)));
    expect(good.sort()).toEqual(['p1', 'p2', 'p3']);
    pool.close();

    const lonely = createSearchPool([{ fen: 'p1', depth: 10, multiPv: 2 }]);
    lonely.addWorker(async () => { throw new Error('engine crashed'); });
    await expect(lonely.evaluate('p1', 10, 2)).rejects.toThrow('engine crashed');
    lonely.close();
  });

  it('drops what is still queued when the analysis ends', async () => {
    const pool = createSearchPool([1, 2].map((n) => ({ fen: `p${n}`, depth: 10, multiPv: 2 })));
    const waiting = pool.evaluate('p2', 10, 2);
    pool.close();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    await expect(pool.evaluate('new', 10, 1)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
