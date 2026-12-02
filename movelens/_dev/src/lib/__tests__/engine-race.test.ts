import { afterEach, describe, expect, it } from 'vitest';
import { StockfishEngine } from '../stockfish';

/** Minimal stand-in for the Stockfish Web Worker: we decide when it prints each line. */
class FakeWorker {
  static last: FakeWorker | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  sent: string[] = [];
  constructor() {
    FakeWorker.last = this;
  }
  postMessage(cmd: string) {
    this.sent.push(cmd);
    if (cmd === 'uci') queueMicrotask(() => this.emit('uciok'));
    if (cmd === 'isready') queueMicrotask(() => this.emit('readyok'));
  }
  emit(line: string) {
    this.onmessage?.({ data: line } as MessageEvent);
  }
  terminate() {}
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// White to move (before 25.Rf1) and black to move (after it) from the reported game.
const FEN_WHITE = '5rk1/p1pp2bp/1p2p1p1/4P3/2PPK1P1/1Q4N1/PP5q/R7 w - - 0 25';
const FEN_BLACK = '5rk1/p1pp2bp/1p2p1p1/4P3/2PPK1P1/1Q4N1/PP5q/5R2 b - - 1 25';

describe('engine search hand-over', () => {
  const g = globalThis as unknown as { Worker: unknown };
  const orig = g.Worker;
  afterEach(() => {
    g.Worker = orig;
  });

  it('ignores lines from a stopped search and waits for its bestmove before the next go', async () => {
    g.Worker = FakeWorker;
    const engine = new StockfishEngine();
    await engine.init();
    const w = FakeWorker.last!;

    // 1) live analysis on the white-to-move position, then the user plays Rf1 (abort).
    const ctrl = new AbortController();
    const live = engine.evaluateFen({ fen: FEN_WHITE, infinite: true, signal: ctrl.signal });
    live.catch(() => {});
    await tick();
    w.emit('info depth 22 seldepth 30 multipv 1 score cp -1200 nodes 1 pv c4c5 b6c5');
    ctrl.abort();

    // 2) evaluate the new, black-to-move position.
    const next = engine.evaluateFen({ fen: FEN_BLACK, depth: 13 });
    await tick();
    // The new search must not start until the old one reported its bestmove.
    expect(w.sent.filter((c) => c.startsWith('go')).length).toBe(1);

    // Old search keeps talking after 'stop' (this used to be read as the new position).
    w.emit('info depth 22 seldepth 31 multipv 1 score cp -1080 nodes 2 pv a1f1 h2g2');
    w.emit('bestmove a1f1 ponder h2g2');
    await tick();
    expect(w.sent.filter((c) => c.startsWith('go')).length).toBe(2);

    // New search: black is +13 from its own side => -13 for white.
    w.emit('info depth 13 seldepth 20 multipv 1 score cp 1320 nodes 3 pv h2g2 b3f3');
    w.emit('bestmove h2g2 ponder b3f3');
    const res = await next;
    expect(res.score.cp).toBe(-1320);
    expect(res.bestMove).toBe('h2g2');
    expect(res.depth).toBe(13);
  });
});
