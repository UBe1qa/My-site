/**
 * Accuracy calibration against Chess.com: analyzes games (JSON: [{id,pgn,acc:{white,black}}]) with the
 * same Stockfish 19 lite build the site uses (Node), then prints per-side raw move data as JSON lines.
 * Usage: npx vite-node tools/calibrate.ts <games.json> [depth]
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parsePgnToGame } from '../src/lib/pgn';
import { parseUciInfoLine, sideToMoveFromFen } from '../src/lib/stockfish';
import { classifyMove, uciToSan } from '../src/lib/eval';
import type { EngineLine, MoveAnalysis, PositionEval } from '../src/types/chess';

const [, , file, depthArg] = process.argv;
const depth = Number(depthArg ?? 14);
const games = JSON.parse(readFileSync(file, 'utf8'));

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

function evalFen(fen: string): Promise<PositionEval> {
  const side = sideToMoveFromFen(fen);
  const lines = new Map<number, EngineLine>();
  return new Promise((resolve) => {
    onLine = (l) => {
      if (l.startsWith('info ')) {
        const p = parseUciInfoLine(l, side);
        if (!p || (p.isBound && lines.has(p.multipv))) return;
        lines.set(p.multipv, { multipv: p.multipv, depth: p.depth, score: p.score, pv: p.pv, pvSan: [] });
      } else if (l.startsWith('bestmove')) {
        const sorted = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
        const top = sorted[0];
        const bm = l.split(/\s+/)[1];
        resolve({
          depth: top?.depth ?? 0,
          score: top?.score ?? { cp: 0, mate: null },
          bestMove: bm && bm !== '(none)' ? bm : null,
          bestMoveSan: uciToSan(fen, bm),
          pv: top?.pv ?? [],
          pvSan: [],
          lines: sorted,
        });
      }
    };
    send(`position fen ${fen}`);
    send(`go depth ${depth}`);
  });
}

(async () => {
  send('uci');
  send('setoption name MultiPV value 2');
  for (const g of games) {
    const game = parsePgnToGame(g.pgn);
    const evals: PositionEval[] = [];
    const analyses: Record<number, MoveAnalysis> = {};
    for (let i = 0; i < game.plies.length; i++) {
      const n = game.plies[i];
      if (n.isCheckmate) {
        evals.push({ depth, score: { cp: null, mate: n.color === 'w' ? 1 : -1 }, bestMove: null, bestMoveSan: null, pv: [], pvSan: [], lines: [] });
      } else if (n.isDraw) {
        evals.push({ depth, score: { cp: 0, mate: null }, bestMove: null, bestMoveSan: null, pv: [], pvSan: [], lines: [] });
      } else {
        evals.push(await evalFen(n.fen));
      }
      if (i > 0 && n.uci && n.color) {
        const prev = game.plies[i - 1];
        analyses[n.ply] = classifyMove({
          ply: n.ply, moverColor: n.color, playedUci: n.uci, evalBefore: evals[i - 1], evalAfter: evals[i],
          isCheckmateAfter: n.isCheckmate, fenBefore: prev.fen, prevAnalysis: analyses[prev.ply] ?? null, prevUci: prev.uci,
        });
      }
    }
    const moves = game.plies.slice(1).map((n) => {
      const a = analyses[n.ply];
      return { c: n.color, acc: a.accuracy, wb: a.winPctBefore, wa: a.winPctAfter, cls: a.classification, san: n.san };
    });
    console.log(JSON.stringify({ id: g.id, ref: g.acc, wr: g.wr, br: g.br, moves }));
  }
  send('quit');
  sf.kill();
})();
