import { describe, expect, it } from 'vitest';
import { analyzePlies, backUpScore, moverValue, refinePosition } from '../analyze';
import { classifyCandidate, scoreToWhiteWinPct } from '../eval';
import { buildTacticalExplanation } from '../explain';
import { parsePgnToGame, SAMPLE_OPERA_PGN } from '../pgn';
import { buildTreeFromPlies } from '../tree';
import type { EngineLine, PositionEval } from '../../types/chess';
import recorded from './fixtures/opera-depth10.json';

const cp = (v: number) => ({ cp: v, mate: null });
const mate = (v: number) => ({ cp: null, mate: v });

function pos(lines: Array<[number | null, number | null, string]>): PositionEval {
  const ls: EngineLine[] = lines.map(([c, m, pv], i) => ({
    multipv: i + 1,
    depth: 10,
    score: { cp: c, mate: m },
    pv: pv.split(' '),
    pvSan: [],
  }));
  return {
    depth: 10,
    score: ls[0].score,
    bestMove: ls[0].pv[0],
    bestMoveSan: null,
    pv: ls[0].pv,
    pvSan: [],
    lines: ls,
  };
}

describe('score bookkeeping between a position and the one before it', () => {
  it('orders mates by speed and sign for each side', () => {
    expect(moverValue(mate(1), 'w')).toBeGreaterThan(moverValue(mate(3), 'w'));
    expect(moverValue(mate(3), 'w')).toBeGreaterThan(moverValue(cp(900), 'w'));
    expect(moverValue(mate(-4), 'w')).toBeGreaterThan(moverValue(mate(-1), 'w'));
    expect(moverValue(cp(-200), 'b')).toBeGreaterThan(moverValue(cp(50), 'b'));
    expect(moverValue(mate(-2), 'b')).toBeGreaterThan(moverValue(cp(-900), 'b'));
  });

  it('adds a move to a mate only when the mating side is the one to play', () => {
    // White plays and then Black is mated in 1: White had mate in 2.
    expect(backUpScore(mate(1), false, 'w')).toEqual(mate(2));
    // Black plays into White's mate in 2: still mate in 2 for White.
    expect(backUpScore(mate(2), false, 'b')).toEqual(mate(2));
    // The move itself was checkmate (stored as mate 1 for the side that gave it).
    expect(backUpScore(mate(1), true, 'w')).toEqual(mate(1));
    expect(backUpScore(mate(-1), true, 'b')).toEqual(mate(-1));
    expect(backUpScore(cp(35), false, 'w')).toEqual(cp(35));
  });
});

describe('refinePosition', () => {
  const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  it('drops the engine choice below the second line when the game showed it fails', () => {
    const raw = pos([
      [120, null, 'e2e4 e7e5'],
      [40, null, 'd2d4 d7d5'],
    ]);
    const child = pos([[-300, null, 'e7e5 g1f3']]);
    const out = refinePosition({ raw, fen, mover: 'w', playedUci: 'e2e4', child, childIsCheckmate: false });
    expect(out.bestMove).toBe('d2d4');
    expect(out.score).toEqual(cp(40));
    expect(out.lines?.map((l) => l.pv[0])).toEqual(['d2d4', 'e2e4']);
    expect(out.lines?.[1].score).toEqual(cp(-300));
  });

  it('promotes the played move when it turned out better than the engine choice', () => {
    const raw = pos([
      [300, null, 'e2e4 e7e5'],
      [250, null, 'd2d4 d7d5'],
    ]);
    const child = pos([[null, 2, 'g8f6 d1h5']]);
    const out = refinePosition({ raw, fen, mover: 'w', playedUci: 'g1f3', child, childIsCheckmate: false });
    expect(out.bestMove).toBe('g1f3');
    // White is the one mating and it is White to move here: one move further away.
    expect(out.score).toEqual(mate(3));
    expect(out.lines).toHaveLength(3);
  });

  it('returns the same object when the game adds nothing', () => {
    const raw = pos([
      [30, null, 'e2e4 e7e5'],
      [20, null, 'd2d4 d7d5'],
    ]);
    const child = pos([[30, null, 'e7e5 g1f3']]);
    expect(
      refinePosition({ raw, fen, mover: 'w', playedUci: 'e2e4', child, childIsCheckmate: false })
    ).toBe(raw);
  });

  it('uses a verified score for an alternative', () => {
    const raw = pos([
      [200, null, 'e2e4 e7e5'],
      [0, null, 'd2d4 d7d5'],
    ]);
    const child = pos([[0, null, 'd7d5 c2c4']]);
    const verified = new Map([['e2e4', { score: cp(10), pv: ['e2e4', 'c7c5'] }]]);
    const out = refinePosition({ raw, fen, mover: 'w', playedUci: 'd2d4', child, childIsCheckmate: false, verified });
    expect(out.score).toEqual(cp(10));
    expect(out.lines?.[0].pv).toEqual(['e2e4', 'c7c5']);
  });
});

describe('whole-game analysis on the recorded depth-10 engine answers (Opera game)', () => {
  const game = parsePgnToGame(SAMPLE_OPERA_PGN);
  const table = recorded as unknown as Record<string, Array<[number | null, number | null, string]>>;
  const evaluate = async (fen: string, depth: number, multiPv: number): Promise<PositionEval> => {
    const r = table[`${fen}|${depth}|${multiPv}`];
    if (!r) throw new Error(`no recorded answer for ${fen} (depth ${depth}, ${multiPv} lines)`);
    return pos(r);
  };

  it('no longer calls 15.Bxd7+ a blunder, and keeps the graph from dipping there', async () => {
    const evals: Record<number, PositionEval> = {};
    const order: number[] = [];
    const res = await analyzePlies({
      plies: game.plies,
      depth: 10,
      evaluate,
      onPositionEval: (ply, ev) => (evals[ply] = ev),
      onMoveAnalyzed: (a) => order.push(a.ply),
    });
    const cls = (ply: number) => res.moveAnalyses[ply].classification;

    // The raw depth-10 search of the position after 15.Bxd7+ thinks Black is only a few pawns down.
    const [rawCp, rawMate] = table[`${game.plies[29].fen}|10|2`][0];
    expect(rawMate).toBeNull();
    expect(scoreToWhiteWinPct({ cp: rawCp, mate: null })).toBeLessThan(85);

    expect(cls(29)).toBe('best');
    expect(res.moveAnalyses[29].winLoss).toBe(0);
    expect(scoreToWhiteWinPct(evals[29].score)).toBeGreaterThan(95);
    // 16.Qb8+ gives up the queen for a forced mate; 17.Rd8# is mate in one, not "the only move".
    expect(cls(31)).toBe('brilliant');
    expect(cls(33)).toBe('best');
    // The losing idea is still marked: 9...b5 (it sits on the inaccuracy/mistake border).
    expect(['inaccuracy', 'mistake', 'blunder']).toContain(cls(18));

    // Every move got a verdict, in game order.
    expect(order).toEqual(game.plies.slice(1).map((p) => p.ply));

    // A move marked as fine never gets a sentence about going wrong.
    const tree = buildTreeFromPlies(game.plies);
    const nodes = Object.values(tree.nodes).filter((n) => n.isMainline && n.ply > 0);
    for (const node of nodes) {
      const analysis = res.moveAnalyses[node.ply];
      const fine = !['inaccuracy', 'mistake', 'miss', 'blunder'].includes(analysis.classification);
      const text = buildTacticalExplanation({
        locale: 'ko',
        node,
        parentFen: game.plies[node.ply - 1].fen,
        analysis,
      });
      if (fine) {
        expect(text).not.toContain('치명적');
        expect(text).not.toContain('놓쳤습니다');
      }
    }
  });

  it('re-checks doubtful moves only while the analysis is shallow', async () => {
    const asked = async (depth: number) => {
      const depths: number[] = [];
      await analyzePlies({
        plies: game.plies,
        depth,
        evaluate: async (fen, d, m) => {
          depths.push(d);
          // Any recorded answer for the position will do: only what gets asked matters here.
          const r = table[`${fen}|10|${m}`] ?? table[`${fen}|12|${m}`] ?? table[`${fen}|10|2`] ?? table[`${fen}|12|1`];
          if (!r) throw new Error(`no recorded answer for ${fen}`);
          return pos(r);
        },
      });
      return depths;
    };
    const shallow = await asked(10);
    expect(Math.max(...shallow)).toBe(12);
    // From depth 14 on: one search per position, none deeper. The deeper re-checks doubled a mistake-heavy game.
    const deep = await asked(14);
    expect(Math.max(...deep)).toBe(14);
    expect(deep.length).toBeLessThanOrEqual(game.plies.length);
    expect(shallow.length).toBeGreaterThan(deep.length);
  });

  it('stops when asked to', async () => {
    const ctrl = new AbortController();
    let calls = 0;
    const p = analyzePlies({
      plies: game.plies,
      depth: 10,
      signal: ctrl.signal,
      evaluate: async (fen, d, m) => {
        if (++calls === 5) ctrl.abort();
        return evaluate(fen, d, m);
      },
    });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBeLessThan(8);
  });
});

describe('badges for candidate moves and set-up positions', () => {
  it('never calls walking into a forced mate "good" when the best move avoids it', () => {
    expect(classifyCandidate(cp(-900), mate(-3), 'w', false)).toBe('inaccuracy');
    expect(classifyCandidate(mate(-5), mate(-3), 'w', false)).toBe('good');
  });

  it('gives no opening-theory badge when the game starts from a set-up position', async () => {
    const { classifyMove } = await import('../eval');
    const before = pos([[20, null, 'e2e4 e7e5']]);
    const base = {
      ply: 1,
      moverColor: 'w' as const,
      playedUci: 'e2e4',
      evalBefore: before,
      evalAfter: before,
      isCheckmateAfter: false,
    };
    expect(classifyMove(base).classification).toBe('book');
    expect(classifyMove({ ...base, fromStandardStart: false }).classification).toBe('best');
  });
});
