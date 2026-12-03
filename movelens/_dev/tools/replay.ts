/**
 * Runs the site's whole-game analysis in Node with the same Stockfish build, to compare verdicts
 * between depths and between the plain forward method ("old") and analyzePlies ("new").
 * Usage: npx vite-node tools/replay.ts <games.json> <out.json> <depth>[,<depth>…] [old|new|both]
 * Env: ENGINES=n shares each analysis between n engines (as the site does), LABEL names the run, TUNING overrides.
 * games.json: [{ id, pgn }]
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { parsePgnToGame } from '../src/lib/pgn';
import { parseUciInfoLine, sideToMoveFromFen } from '../src/lib/stockfish';
import { analyzePlies, plannedSearches } from '../src/lib/analyze';
import { createSearchPool } from '../src/lib/pool';
import { classifyMove, uciToSan } from '../src/lib/eval';
import type { EngineLine, MoveAnalysis, PositionEval } from '../src/types/chess';

const [, , file, outFile, depthsArg, modeArg] = process.argv;
const depths = (depthsArg ?? '10').split(',').map(Number);
const mode = modeArg ?? 'both';
const tuning = process.env.TUNING ? JSON.parse(process.env.TUNING) : undefined;
const label = process.env.LABEL ?? 'new';
const games = JSON.parse(readFileSync(file, 'utf8')) as Array<{ id: string; pgn: string }>;

let searches = 0;

/** One Stockfish process. ENGINES=n shares each analysis between n of them, as the site does. */
function makeEngine() {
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

  function evalFen(fen: string, depth: number, multiPv: number): Promise<PositionEval> {
    const side = sideToMoveFromFen(fen);
    const lines = new Map<number, EngineLine>();
    searches++;
    const started = Date.now();
    const slow = setTimeout(() => console.error('slow search', depth, multiPv, fen), 20000);
    return new Promise((resolve) => {
      onLine = (l) => {
        if (l.startsWith('info ')) {
          const p = parseUciInfoLine(l, side);
          if (!p || (p.isBound && lines.has(p.multipv))) return;
          lines.set(p.multipv, { multipv: p.multipv, depth: p.depth, score: p.score, pv: p.pv, pvSan: [] });
        } else if (l.startsWith('bestmove')) {
          clearTimeout(slow);
          if (Date.now() - started > 20000) console.error('  …took', Date.now() - started, 'ms');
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
      send(`setoption name MultiPV value ${multiPv}`);
      send(`position fen ${fen}`);
      send(`go depth ${depth}`);
    });
  }

  function newGame(): Promise<void> {
    return new Promise((resolve) => {
      onLine = (l) => l === 'readyok' && resolve();
      send('ucinewgame');
      send('isready');
    });
  }
  return { send, evalFen, newGame, kill: () => sf.kill() };
}

const engineCount = Math.max(1, Number(process.env.ENGINES ?? 1));
const engines = Array.from({ length: engineCount }, makeEngine);
const { evalFen } = engines[0];
const newGame = () => Promise.all(engines.map((e) => e.newGame())).then(() => undefined);

(async () => {
  engines.forEach((e, k) => {
    e.send('uci');
    e.send(`setoption name Hash value ${k === 0 ? 32 : 16}`);
  });
  const out: Record<string, unknown> = {};
  for (const g of games) {
    const game = parsePgnToGame(g.pgn);
    const plies = game.plies;
    for (const depth of depths) {
      if (mode !== 'new') {
        await newGame();
        const t = Date.now();
        searches = 0;
        const evals: PositionEval[] = [];
        const an: Record<number, MoveAnalysis> = {};
        for (let i = 0; i < plies.length; i++) {
          const n = plies[i];
          if (n.isCheckmate) evals.push({ depth, score: { cp: null, mate: n.color === 'w' ? 1 : -1 }, bestMove: null, bestMoveSan: null, pv: [], pvSan: [], lines: [] });
          else if (n.isDraw) evals.push({ depth, score: { cp: 0, mate: null }, bestMove: null, bestMoveSan: null, pv: [], pvSan: [], lines: [] });
          else evals.push(await evalFen(n.fen, i === 0 ? Math.min(depth, 10) : depth, 2));
          if (i > 0 && n.uci && n.color) {
            an[n.ply] = classifyMove({
              ply: n.ply, moverColor: n.color, playedUci: n.uci, evalBefore: evals[i - 1], evalAfter: evals[i],
              isCheckmateAfter: n.isCheckmate, fenBefore: plies[i - 1].fen, prevAnalysis: an[plies[i - 1].ply] ?? null, prevUci: plies[i - 1].uci,
            });
          }
        }
        out[`${g.id}|old|${depth}`] = { ms: Date.now() - t, searches, moves: plies.slice(1).map((n) => ({ ply: n.ply, san: n.san, cls: an[n.ply]?.classification, loss: Math.round((an[n.ply]?.winLoss ?? 0) * 10) / 10, best: an[n.ply]?.bestMoveSan, w: Math.round(n.color === 'w' ? an[n.ply].winPctAfter : 100 - an[n.ply].winPctAfter) })) };
        console.error(g.id, 'old', depth, Date.now() - t, 'ms', searches, 'searches');
      }
      if (mode !== 'old') {
        await newGame();
        const t = Date.now();
        searches = 0;
        const pool = engineCount > 1 ? createSearchPool(plannedSearches(plies, depth)) : null;
        if (pool) engines.forEach((e) => pool.addWorker(e.evalFen));
        const res = await analyzePlies({ plies, depth, evaluate: pool ? pool.evaluate : evalFen, tuning });
        pool?.close();
        const an = res.moveAnalyses;
        out[`${g.id}|${label}|${depth}`] = { ms: Date.now() - t, searches, moves: plies.slice(1).map((n) => ({ ply: n.ply, san: n.san, cls: an[n.ply]?.classification, loss: Math.round((an[n.ply]?.winLoss ?? 0) * 10) / 10, best: an[n.ply]?.bestMoveSan, w: Math.round(n.color === 'w' ? an[n.ply].winPctAfter : 100 - an[n.ply].winPctAfter) })) };
        console.error(g.id, label, depth, Date.now() - t, 'ms', searches, 'searches');
      }
    }
  }
  writeFileSync(outFile, JSON.stringify(out));
  engines.forEach((e) => e.kill());
  process.exit(0);
})();
