/**
 * Records the engine's answers during a depth-10 analysis of the sample game, for
 * src/lib/__tests__/analyze.test.ts. Run again after changing how analyzePlies asks the engine:
 * npx vite-node tools/record-fixture.ts src/lib/__tests__/fixtures/opera-depth10.json
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parsePgnToGame, SAMPLE_OPERA_PGN } from '../src/lib/pgn';
import { parseUciInfoLine, sideToMoveFromFen } from '../src/lib/stockfish';
import { analyzePlies } from '../src/lib/analyze';
import type { EngineLine, PositionEval } from '../src/types/chess';

const sf = spawn('node', ['node_modules/stockfish/bin/stockfish-19-lite-single.js']);
let buf = '';
let onLine: ((l: string) => void) | null = null;
sf.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    onLine?.(line);
  }
});
const send = (c: string) => sf.stdin.write(c + '\n');
const rec: Record<string, unknown> = {};

function evalFen(fen: string, depth: number, multiPv: number): Promise<PositionEval> {
  const side = sideToMoveFromFen(fen);
  const lines = new Map<number, EngineLine>();
  return new Promise((resolve) => {
    onLine = (l) => {
      if (l.startsWith('info ')) {
        const p = parseUciInfoLine(l, side);
        if (!p || (p.isBound && lines.has(p.multipv))) return;
        lines.set(p.multipv, { multipv: p.multipv, depth: p.depth, score: p.score, pv: p.pv.slice(0, 5), pvSan: [] });
      } else if (l.startsWith('bestmove')) {
        const sorted = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
        const top = sorted[0];
        const bm = l.split(/\s+/)[1];
        rec[`${fen}|${depth}|${multiPv}`] = sorted.map((x) => [x.score.cp, x.score.mate, x.pv.join(' ')]);
        resolve({
          depth: top?.depth ?? 0,
          score: top?.score ?? { cp: 0, mate: null },
          bestMove: bm && bm !== '(none)' ? bm : null,
          bestMoveSan: null,
          pv: top?.pv ?? [],
          pvSan: [],
          lines: sorted,
        });
      }
    };
    send(`setoption name MultiPV value ${multiPv}`);
    send(`position fen ${fen}`);
    send(`go depth ${depth}`);
  });
}

(async () => {
  send('uci');
  const game = parsePgnToGame(SAMPLE_OPERA_PGN);
  const res = await analyzePlies({ plies: game.plies, depth: 10, evaluate: evalFen });
  writeFileSync(process.argv[2], JSON.stringify(rec));
  console.log(game.plies.slice(1).map((n) => `${n.ply}:${n.san}:${res.moveAnalyses[n.ply].classification}`).join(' '));
  sf.kill();
  process.exit(0);
})();
