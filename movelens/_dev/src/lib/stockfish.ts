import type { EngineLine, EngineScore, PlyNode, PositionEval } from '../types/chess';
import { analyzePlies, plannedSearches } from './analyze';
import { analysisEngineCount, createSearchPool } from './pool';
import { normalizeScoreToWhite, uciListToSan, uciToSan } from './eval';
import type { MoveAnalysis } from '../types/chess';

export interface ParsedInfoLine {
  depth: number;
  multipv: number;
  score: EngineScore;
  pv: string[];
  isBound: boolean;
}

/**
 * Pure parser for UCI `info` lines.
 */
export function parseUciInfoLine(line: string, sideToMove: 'w' | 'b'): ParsedInfoLine | null {
  if (!line.startsWith('info ')) return null;
  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  const pvMatch = line.match(/\bpv\s+(.+)$/);
  if (!depthMatch || !scoreMatch) return null;

  const depth = parseInt(depthMatch[1], 10);
  const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
  const multipv = multipvMatch ? parseInt(multipvMatch[1], 10) : 1;

  const scoreType = scoreMatch[1];
  const scoreVal = parseInt(scoreMatch[2], 10);
  const rawScore: EngineScore =
    scoreType === 'cp'
      ? { cp: scoreVal, mate: null }
      : { cp: null, mate: scoreVal };

  const normalized = normalizeScoreToWhite(rawScore, sideToMove);
  const pv = pvMatch ? pvMatch[1].trim().split(/\s+/).filter(Boolean) : [];
  const isBound = /\b(upperbound|lowerbound)\b/.test(line);

  return {
    depth,
    multipv,
    score: normalized,
    pv,
    isBound,
  };
}

/** Extra engines of a whole-game analysis are let go this long after it ends (they hold memory). */
const HELPER_RELEASE_MS = 60_000;
/** How often a running search reports progress to the screen. */
const LIVE_UPDATE_INTERVAL_MS = 200;

export function sideToMoveFromFen(fen: string): 'w' | 'b' {
  const parts = fen.split(' ');
  return parts[1] === 'b' ? 'b' : 'w';
}

export class StockfishEngine {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private currentListener: ((line: string) => void) | null = null;
  /** True from `go` until the engine prints `bestmove` (even after the caller gave up on it). */
  private searching = false;
  private idleWaiters: Array<() => void> = [];
  private readyWaiters: Array<() => void> = [];
  /** Extra engines that share a whole-game analysis with this one. */
  private helpers: StockfishEngine[] = [];
  private helperReleaseTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly hashMb = 32) {}

  async init(): Promise<void> {
    if (this.ready && this.worker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = new Promise<void>((resolve, reject) => {
      try {
        const worker = new Worker(`${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`);
        this.worker = worker;

        const timeout = setTimeout(() => {
          reject(new Error('Stockfish init timed out'));
        }, 15000);

        let gotUciOk = false;

        worker.onmessage = (event: MessageEvent) => {
          const text = typeof event.data === 'string' ? event.data : String(event.data ?? '');
          const lines = text.split(/\r?\n/);
          for (const line of lines) {
            if (!line) continue;
            if (!this.ready) {
              if (line === 'uciok' && !gotUciOk) {
                gotUciOk = true;
                worker.postMessage(`setoption name Hash value ${this.hashMb}`);
                worker.postMessage('isready');
              } else if (line === 'readyok') {
                clearTimeout(timeout);
                this.ready = true;
                resolve();
              }
            }
            if (line === 'readyok') {
              const waiters = this.readyWaiters;
              this.readyWaiters = [];
              waiters.forEach((fn) => fn());
            }
            if (this.currentListener) {
              this.currentListener(line);
            }
            if (line.startsWith('bestmove')) {
              this.markIdle();
            }
          }
        };

        worker.onerror = (err) => {
          clearTimeout(timeout);
          this.ready = false;
          this.initPromise = null;
          reject(err);
        };

        worker.postMessage('uci');
      } catch (err) {
        this.initPromise = null;
        reject(err);
      }
    });

    return this.initPromise;
  }

  private send(cmd: string): void {
    this.worker?.postMessage(cmd);
  }

  private markIdle(): void {
    this.searching = false;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    waiters.forEach((fn) => fn());
  }

  /**
   * Stop any search still running inside the engine and wait for its `bestmove`.
   * Without this, a stopped search keeps printing `info`/`bestmove` lines for the OLD
   * position after a new search has started, and those lines get read with the new
   * position's side to move (score sign flipped, stale best move, early resolve).
   */
  private async waitUntilIdle(): Promise<void> {
    while (this.searching && this.worker) {
      this.send('stop');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          // Engine never answered; give up on the old search rather than hang forever.
          this.idleWaiters = this.idleWaiters.filter((fn) => fn !== done);
          this.searching = false;
          resolve();
        }, 4000);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        this.idleWaiters.push(done);
      });
    }
  }

  stop(): void {
    if (this.worker && this.searching) {
      this.send('stop');
    }
  }

  private releaseHelpers(): void {
    if (this.helperReleaseTimer !== null) {
      clearTimeout(this.helperReleaseTimer);
      this.helperReleaseTimer = null;
    }
    const helpers = this.helpers;
    this.helpers = [];
    helpers.forEach((h) => h.terminate());
  }

  /** Forget the previous game (clears the engine's memory of earlier searches). */
  private async newGame(): Promise<void> {
    await this.init();
    await this.waitUntilIdle();
    this.send('ucinewgame');
    await this.waitForReady();
  }

  terminate(): void {
    this.releaseHelpers();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.ready = false;
    this.initPromise = null;
    this.currentListener = null;
    this.markIdle();
    const readyWaiters = this.readyWaiters;
    this.readyWaiters = [];
    readyWaiters.forEach((fn) => fn());
  }

  private waitForReady(): Promise<void> {
    return new Promise<void>((resolve) => {
      if (!this.worker) {
        resolve();
        return;
      }
      this.readyWaiters.push(resolve);
      this.send('isready');
    });
  }

  /**
   * Evaluate a single FEN position by depth, movetimeMs, or infinite search (with optional MultiPV).
   */
  async evaluateFen(options: {
    fen: string;
    depth?: number;
    movetimeMs?: number;
    infinite?: boolean;
    multiPv?: number;
    signal?: AbortSignal;
    onUpdate?: (evalData: PositionEval) => void;
  }): Promise<PositionEval> {
    await this.init();
    if (!this.worker) throw new Error('Engine not initialized');

    const { fen, depth = 14, movetimeMs, infinite = false, multiPv = 1, signal, onUpdate } = options;
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    // Loop: another caller may grab the engine between our wake-up and our claim.
    while (this.searching) {
      await this.waitUntilIdle();
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
    }

    const side = sideToMoveFromFen(fen);
    const linesByMultiPv = new Map<number, EngineLine>();
    // Turning a line into readable moves replays it on a board, which is slow on phones.
    // The engine prints many lines a second, so do it only for lines that get shown.
    const sanCache = new Map<string, string[]>();
    const sanFor = (pv: string[]): string[] => {
      const key = pv.slice(0, 6).join(' ');
      let san = sanCache.get(key);
      if (!san) {
        san = uciListToSan(fen, pv, 6);
        sanCache.set(key, san);
      }
      return san;
    };
    let bestScore: EngineScore = { cp: 0, mate: null };
    let bestDepth = 0;
    let bestPv: string[] = [];

    return new Promise<PositionEval>((resolve, reject) => {
      let settled = false;

      const buildResult = (bestMoveFromEnd?: string | null): PositionEval => {
        const sortedLines = [...linesByMultiPv.values()]
          .sort((a, b) => a.multipv - b.multipv)
          .map((ln) => ({ ...ln, pvSan: sanFor(ln.pv) }));
        const topLine = sortedLines[0];
        const finalBestMove =
          bestMoveFromEnd && bestMoveFromEnd !== '(none)'
            ? bestMoveFromEnd
            : topLine?.pv[0] ?? bestPv[0] ?? null;
        const finalPv = topLine?.pv ?? bestPv;
        const finalScore = topLine?.score ?? bestScore;
        const finalDepth = topLine?.depth ?? bestDepth;

        return {
          depth: finalDepth,
          score: finalScore,
          bestMove: finalBestMove,
          bestMoveSan: uciToSan(fen, finalBestMove),
          pv: finalPv,
          pvSan: sanFor(finalPv),
          lines: sortedLines,
        };
      };

      // Progress reports go out a few times a second at most, always with the newest lines.
      let updateTimer: ReturnType<typeof setTimeout> | null = null;
      const scheduleUpdate = () => {
        if (!onUpdate || updateTimer !== null) return;
        updateTimer = setTimeout(() => {
          updateTimer = null;
          if (!settled) onUpdate(buildResult());
        }, LIVE_UPDATE_INTERVAL_MS);
      };

      const cleanup = () => {
        if (updateTimer !== null) {
          clearTimeout(updateTimer);
          updateTimer = null;
        }
        if (this.currentListener === listener) {
          this.currentListener = null;
        }
        signal?.removeEventListener('abort', onAbort);
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        this.send('stop');
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      const listener = (line: string) => {
        if (settled) return;

        if (line.startsWith('info ')) {
          const parsed = parseUciInfoLine(line, side);
          if (!parsed) return;
          if (parsed.isBound && linesByMultiPv.has(parsed.multipv)) return;

          const entry: EngineLine = {
            multipv: parsed.multipv,
            depth: parsed.depth,
            score: parsed.score,
            pv: parsed.pv,
            pvSan: [],
          };
          linesByMultiPv.set(parsed.multipv, entry);

          if (parsed.multipv === 1) {
            bestScore = parsed.score;
            bestDepth = parsed.depth;
            bestPv = parsed.pv;
          }

          if (parsed.depth >= 4) {
            scheduleUpdate();
          }
        } else if (line.startsWith('bestmove ')) {
          settled = true;
          const parts = line.split(/\s+/);
          const bm = parts[1] ?? null;
          cleanup();
          resolve(buildResult(bm));
        }
      };
      this.currentListener = listener;
      this.searching = true;

      this.send(`setoption name MultiPV value ${multiPv}`);
      this.send(`position fen ${fen}`);
      if (infinite) {
        this.send('go infinite');
      } else if (movetimeMs && movetimeMs > 0) {
        this.send(`go movetime ${Math.round(movetimeMs)}`);
      } else {
        this.send(`go depth ${depth}`);
      }
    });
  }

  /**
   * Analyze all plies of a game and emit each MoveAnalysis as soon as ready.
   * The positions are searched by several engines side by side (as many as the device has cores
   * to spare); the verdicts still come out in game order.
   */
  async analyzeGame(options: {
    plies: PlyNode[];
    depth: number;
    signal?: AbortSignal;
    /** How many engines to use (this one included). Default: what the device can spare. */
    engines?: number;
    onPositionEval?: (ply: number, posEval: PositionEval) => void;
    onMoveAnalyzed?: (analysis: MoveAnalysis) => void;
    onProgress?: (current: number, total: number) => void;
  }): Promise<{
    positionEvals: Record<number, PositionEval>;
    moveAnalyses: Record<number, MoveAnalysis>;
  }> {
    const { plies, depth, signal, onPositionEval, onMoveAnalyzed, onProgress } = options;
    const planned = plannedSearches(plies, depth);
    const count = Math.max(1, Math.min(options.engines ?? analysisEngineCount(), planned.length));
    if (this.helperReleaseTimer !== null) {
      clearTimeout(this.helperReleaseTimer);
      this.helperReleaseTimer = null;
    }
    while (this.helpers.length < count - 1) this.helpers.push(new StockfishEngine(16));

    const pool = createSearchPool(planned);
    const join = async (engine: StockfishEngine) => {
      await engine.newGame();
      pool.addWorker((fen, d, multiPv) => engine.evaluateFen({ fen, depth: d, multiPv, signal }));
    };
    try {
      await join(this);
      // A helper that cannot start just does not help; the analysis goes on without it.
      for (const helper of this.helpers.slice(0, count - 1)) join(helper).catch(() => {});
      return await analyzePlies({
        plies,
        depth,
        signal,
        evaluate: pool.evaluate,
        onPositionEval,
        onMoveAnalyzed,
        onProgress,
      });
    } finally {
      pool.close();
      this.helpers.forEach((h) => h.stop());
      this.helperReleaseTimer = setTimeout(() => this.releaseHelpers(), HELPER_RELEASE_MS);
    }
  }
}
