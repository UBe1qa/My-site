/**
 * Makes club-level test games: the engine plays both sides at a shallow depth and now and then
 * picks a weaker move, so the games contain real mistakes. Usage: npx vite-node tools/mkgames.ts <out.json> [count] [seed]
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';

const [, , outFile, countArg, seedArg] = process.argv;
let seed = Number(seedArg ?? 7);
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const sf = spawn('node', ['node_modules/stockfish/bin/stockfish-19-lite-single.js']);
let buf = '';
let onLine: ((l: string) => void) | null = null;
sf.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); onLine?.(line); }
});
const send = (c: string) => sf.stdin.write(c + '\n');
function top(fen: string, depth: number, n: number): Promise<string[]> {
  const moves: string[] = [];
  return new Promise((resolve) => {
    onLine = (l) => {
      const m = l.match(/multipv (\d+) .* pv (\S+)/);
      if (l.startsWith('info ') && m) moves[Number(m[1]) - 1] = m[2];
      else if (l.startsWith('bestmove')) resolve(moves.filter(Boolean));
    };
    send(`setoption name MultiPV value ${n}`);
    send(`position fen ${fen}`);
    send(`go depth ${depth}`);
  });
}
(async () => {
  send('uci');
  const games = [];
  for (let g = 0; g < Number(countArg ?? 6); g++) {
    const chess = new Chess();
    const sloppy = 0.12 + 0.06 * (g % 4);
    while (!chess.isGameOver() && chess.history().length < 90) {
      const r = rnd();
      let uci: string;
      if (chess.history().length < 2 || r < sloppy) {
        const c = await top(chess.fen(), 3, 5);
        uci = c[Math.floor(rnd() * c.length)];
      } else {
        uci = (await top(chess.fen(), 5 + Math.floor(rnd() * 4), 1))[0];
      }
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    }
    games.push({ id: `club${g + 1}`, pgn: chess.pgn() });
    console.error(`club${g + 1}`, chess.history().length, chess.isCheckmate() ? 'mate' : '');
  }
  writeFileSync(outFile, JSON.stringify(games));
  sf.kill();
  process.exit(0);
})();
