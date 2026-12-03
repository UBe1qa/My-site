import type { PositionEval } from '../types/chess';
import type { EvaluateFn } from './analyze';

export interface PlannedSearch {
  fen: string;
  depth: number;
  multiPv: number;
}

interface Job extends PlannedSearch {
  promise: Promise<PositionEval>;
  resolve: (ev: PositionEval) => void;
  reject: (err: unknown) => void;
  started: boolean;
}

const isAbort = (err: unknown): boolean => (err as { name?: string } | null)?.name === 'AbortError';

/**
 * Shares the searches of one whole-game analysis between several engines.
 *
 * The analysis asks for one position at a time and waits for it, but which positions it will ask
 * for is known up front. They are queued here in game order and every engine that joins takes the
 * next one, so the answers are already there (or under way) when the analysis gets to them.
 * A search nobody planned (the extra look at a doubtful move) jumps the queue.
 */
export function createSearchPool(planned: PlannedSearch[]): {
  evaluate: EvaluateFn;
  addWorker: (run: EvaluateFn) => void;
  close: () => void;
} {
  const jobs = new Map<string, Job>();
  const queue: Job[] = [];
  const idle: Array<() => void> = [];
  let workers = 0;
  let closed = false;

  const keyOf = (s: PlannedSearch) => `${s.fen}|${s.depth}|${s.multiPv}`;
  const make = (s: PlannedSearch): Job => {
    let resolve!: (ev: PositionEval) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<PositionEval>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // A planned search may fail (analysis stopped) before anyone waits for it.
    promise.catch(() => {});
    const job: Job = { ...s, promise, resolve, reject, started: false };
    jobs.set(keyOf(s), job);
    return job;
  };
  const wakeOne = () => idle.shift()?.();

  for (const s of planned) {
    if (!jobs.has(keyOf(s))) queue.push(make(s));
  }

  const evaluate: EvaluateFn = (fen, depth, multiPv) => {
    const wanted = { fen, depth, multiPv };
    let job = jobs.get(keyOf(wanted));
    if (!job) {
      job = make(wanted);
      if (closed) job.reject(new DOMException('Aborted', 'AbortError'));
      else {
        queue.unshift(job);
        wakeOne();
      }
    } else if (!job.started) {
      const i = queue.indexOf(job);
      if (i > 0) {
        queue.splice(i, 1);
        queue.unshift(job);
      }
    }
    return job.promise;
  };

  const addWorker = (run: EvaluateFn) => {
    workers++;
    void (async () => {
      while (!closed) {
        const job = queue.shift();
        if (!job) {
          await new Promise<void>((r) => idle.push(r));
          continue;
        }
        job.started = true;
        try {
          job.resolve(await run(job.fen, job.depth, job.multiPv));
        } catch (err) {
          workers--;
          if (!isAbort(err) && workers > 0 && !closed) {
            // This engine broke: hand its search back to the others and stop using it.
            job.started = false;
            queue.unshift(job);
            wakeOne();
          } else {
            job.reject(err);
          }
          return;
        }
      }
    })();
  };

  const close = () => {
    closed = true;
    idle.splice(0).forEach((fn) => fn());
    const err = new DOMException('Aborted', 'AbortError');
    queue.splice(0).forEach((job) => job.reject(err));
  };

  return { evaluate, addWorker, close };
}

/** How many engines a whole-game analysis may run side by side on this device. */
export function analysisEngineCount(): number {
  if (typeof navigator === 'undefined') return 1;
  const cores = navigator.hardwareConcurrency || 2;
  const memoryGb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const small =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 768px)').matches
      : false;
  let limit = small ? 3 : 6;
  if (memoryGb && memoryGb <= 2) limit = Math.min(limit, 2);
  // One core stays free for the page itself.
  return Math.max(1, Math.min(limit, cores - 1));
}
