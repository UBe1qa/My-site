import { Chess } from 'chess.js';
import type { EngineLine, EngineScore, MoveAnalysis, PlyNode, PositionEval } from '../types/chess';
import { classifyMove, scoreToMoverWinPct, uciListToSan, uciToSan } from './eval';

/**
 * Whole-game analysis.
 *
 * A fixed-depth search of one position can miss something that the search of the very next
 * position sees at once (a quiet mate two moves away, say). Judging a move from those two
 * unrelated numbers then calls a winning move a blunder and puts a false dip in the graph.
 * So each position's score is corrected with what the positions after it turned out to be
 * worth (`refinePosition`), a few plies back, before the move leading out of it is judged.
 * And before a move is called an inaccuracy or worse, the move it is compared against gets
 * the same extra look (`verify`), so both sides of the comparison were searched equally deep.
 */

export type EvaluateFn = (fen: string, depth: number, multiPv: number) => Promise<PositionEval>;

/** How many later positions feed back into a position before the move out of it is judged. */
export const LOOKAHEAD_PLIES = 4;
/** A move that seems to lose at least this much winning chance gets its comparison move checked. */
export const VERIFY_MIN_LOSS = 6.5;
/** Extra depth for that check. */
export const VERIFY_EXTRA_DEPTH = 2;
/** A move still losing this much after the check gets its own position searched again, deeper. */
export const RECHECK_MIN_LOSS = 6.5;
/** Extra depth for that second look (0 = off). */
export const RECHECK_EXTRA_DEPTH = 2;
/**
 * Both checks are for shallow analyses only. Against depth 18 on the same 8 games (660 moves), at
 * depth 12 they take the moves put on the wrong side of "mistake" from 7 to 4 for about a sixth
 * more time. At depth 14 they change nothing measurable (6 with or without), while a search two
 * plies deeper costs over three times a normal one there and doubled the time of a game full of
 * mistakes (44 s against 22 s in the browser).
 */
export const CHECK_BELOW_DEPTH = 14;
/*
 * Measured 2026-12-03 on 8 games (660 moves) against the same method at depth 18
 * (`tools/replay.ts`): at depth 10 the plain forward method put 4 moves two steps off (a winning
 * move called a blunder, a blunder called best) and 9 on the wrong side of "mistake"; this one
 * 0 to 1 and 4 to 5, for about a quarter more time. Depth 12 costs 2.4 times depth 10.
 */

export interface AnalysisTuning {
  lookaheadPlies?: number;
  verifyMinLoss?: number;
  verifyExtraDepth?: number;
  recheckMinLoss?: number;
  recheckExtraDepth?: number;
  checkBelowDepth?: number;
}

const START_BOARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w';

const sameMove = (a: string | null | undefined, b: string | null | undefined): boolean =>
  Boolean(a) && Boolean(b) && a!.toLowerCase() === b!.toLowerCase();

/** Orders scores for one side: higher is better for `mover`, and a faster mate beats a slower one. */
export function moverValue(score: EngineScore, mover: 'w' | 'b'): number {
  const sign = mover === 'w' ? 1 : -1;
  if (score.mate !== null) {
    const m = score.mate * sign;
    if (m > 0) return 1_000_000 - m;
    if (m < 0) return -1_000_000 - m;
    return 0;
  }
  return (score.cp ?? 0) * sign;
}

/**
 * The score of a position, seen from the position one move earlier (White's perspective both).
 * Only mate distances change: the side that mates needs one more move when it is the one to play.
 * A checkmate position is stored as mate 1 for the side that delivered it, which already is the
 * parent's "mate in 1".
 */
export function backUpScore(
  child: EngineScore,
  childIsCheckmate: boolean,
  parentMover: 'w' | 'b'
): EngineScore {
  if (child.mate === null || childIsCheckmate) return child;
  const winner = child.mate > 0 ? 'w' : 'b';
  if (winner !== parentMover) return child;
  return { cp: null, mate: child.mate + (child.mate > 0 ? 1 : -1) };
}

export interface VerifiedMove {
  score: EngineScore;
  pv: string[];
}

interface Candidate {
  move: string;
  score: EngineScore;
  pv: string[];
  depth: number;
}

/**
 * Correct a position's engine result with better knowledge of single moves: the played move is
 * worth what the next position turned out to be worth, and a verified alternative is worth what
 * its own deeper search said. The best of the candidates becomes the position's score.
 * Returns `raw` itself when nothing changes.
 */
export function refinePosition(params: {
  raw: PositionEval;
  fen: string;
  mover: 'w' | 'b';
  playedUci: string | null;
  child: PositionEval | null;
  childIsCheckmate: boolean;
  verified?: Map<string, VerifiedMove>;
}): PositionEval {
  const { raw, fen, mover, playedUci, child, childIsCheckmate, verified } = params;
  if (!raw.bestMove) return raw;

  const cands: Candidate[] = [];
  for (const ln of raw.lines ?? []) {
    const move = ln.pv[0];
    if (!move || cands.some((c) => sameMove(c.move, move))) continue;
    cands.push({ move, score: ln.score, pv: ln.pv, depth: ln.depth });
  }
  if (cands.length === 0) {
    cands.push({ move: raw.bestMove, score: raw.score, pv: raw.pv, depth: raw.depth });
  }
  const before = cands.map((c) => `${c.move}:${c.score.cp}:${c.score.mate}`).join('|');

  for (const c of cands) {
    const v = verified?.get(c.move.toLowerCase());
    if (v && !sameMove(c.move, playedUci)) {
      c.score = v.score;
      c.pv = v.pv;
    }
  }

  if (playedUci && child) {
    const backed = backUpScore(child.score, childIsCheckmate, mover);
    const pv = [playedUci, ...child.pv];
    const hit = cands.find((c) => sameMove(c.move, playedUci));
    if (hit) {
      hit.score = backed;
      hit.pv = pv;
    } else {
      cands.push({ move: playedUci, score: backed, pv, depth: child.depth });
    }
  }

  // Stable sort: on a tie the engine's own order stays.
  const sorted = cands
    .map((c, i) => ({ c, i }))
    .sort((a, b) => moverValue(b.c.score, mover) - moverValue(a.c.score, mover) || a.i - b.i)
    .map((x) => x.c);

  const after = sorted.map((c) => `${c.move}:${c.score.cp}:${c.score.mate}`).join('|');
  if (after === before) return raw;

  const lines: EngineLine[] = sorted.map((c, i) => ({
    multipv: i + 1,
    depth: c.depth,
    score: c.score,
    pv: c.pv,
    pvSan: uciListToSan(fen, c.pv, 6),
  }));
  const top = sorted[0];
  return {
    depth: raw.depth,
    score: top.score,
    bestMove: top.move,
    bestMoveSan: uciToSan(fen, top.move),
    pv: top.pv,
    pvSan: lines[0].pvSan,
    lines,
  };
}

function terminalEval(depth: number, score: EngineScore): PositionEval {
  return { depth, score, bestMove: null, bestMoveSan: null, pv: [], pvSan: [], lines: [] };
}

/**
 * Analyze every position of a game in order and report each move's verdict as soon as it is
 * settled (a few plies behind the engine, see LOOKAHEAD_PLIES). Corrected position scores are
 * reported again through `onPositionEval`.
 */
/** The starting position gets a lighter search so the first result shows up fast. */
const firstPassDepth = (j: number, depth: number): number => (j === 0 ? Math.min(depth, 10) : depth);
/** Two lines, so an "only move" (big gap to the second best) can be told from an ordinary best move. */
const FIRST_PASS_LINES = 2;

/** The searches the main pass will ask for, in order, so several engines can start on them ahead of it. */
export function plannedSearches(
  plies: PlyNode[],
  depth: number
): Array<{ fen: string; depth: number; multiPv: number }> {
  return plies.flatMap((node, j) =>
    node.isCheckmate || node.isDraw ? [] : [{ fen: node.fen, depth: firstPassDepth(j, depth), multiPv: FIRST_PASS_LINES }]
  );
}

export async function analyzePlies(options: {
  plies: PlyNode[];
  depth: number;
  evaluate: EvaluateFn;
  signal?: AbortSignal;
  onPositionEval?: (ply: number, posEval: PositionEval) => void;
  onMoveAnalyzed?: (analysis: MoveAnalysis) => void;
  onProgress?: (current: number, total: number) => void;
  tuning?: AnalysisTuning;
}): Promise<{
  positionEvals: Record<number, PositionEval>;
  moveAnalyses: Record<number, MoveAnalysis>;
}> {
  const { plies, depth, evaluate, signal, onPositionEval, onMoveAnalyzed, onProgress } = options;
  const lookahead = options.tuning?.lookaheadPlies ?? LOOKAHEAD_PLIES;
  const verifyMinLoss = options.tuning?.verifyMinLoss ?? VERIFY_MIN_LOSS;
  const verifyExtraDepth = options.tuning?.verifyExtraDepth ?? VERIFY_EXTRA_DEPTH;
  const recheckMinLoss = options.tuning?.recheckMinLoss ?? RECHECK_MIN_LOSS;
  const recheckExtraDepth = options.tuning?.recheckExtraDepth ?? RECHECK_EXTRA_DEPTH;
  const checks = depth < (options.tuning?.checkBelowDepth ?? CHECK_BELOW_DEPTH);
  const rechecked: boolean[] = [];
  const n = plies.length;
  const total = Math.max(0, n - 1);
  const raw: PositionEval[] = [];
  const cur: PositionEval[] = [];
  const verified: Array<Map<string, VerifiedMove> | undefined> = [];
  const positionEvals: Record<number, PositionEval> = {};
  const moveAnalyses: Record<number, MoveAnalysis> = {};
  const fromStandardStart = n > 0 && plies[0].fen.startsWith(START_BOARD);

  const checkAbort = () => {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  };
  /** Side to move in position k = the side that plays the next game move. */
  const moverAt = (k: number): 'w' | 'b' => plies[k + 1].color ?? 'w';

  const setPosition = (k: number, ev: PositionEval) => {
    if (cur[k] === ev) return;
    cur[k] = ev;
    positionEvals[plies[k].ply] = ev;
    onPositionEval?.(plies[k].ply, ev);
  };

  /** Recompute position k from its raw search, the position after it and any verified moves. */
  const recompute = (k: number) => {
    if (k < 0 || k + 1 >= n || !cur[k + 1] || !plies[k + 1].uci) return;
    const next = refinePosition({
      raw: raw[k],
      fen: plies[k].fen,
      mover: moverAt(k),
      playedUci: plies[k + 1].uci,
      child: cur[k + 1],
      childIsCheckmate: plies[k + 1].isCheckmate,
      verified: verified[k],
    });
    const prev = cur[k];
    const same =
      prev &&
      prev.bestMove === next.bestMove &&
      prev.score.cp === next.score.cp &&
      prev.score.mate === next.score.mate &&
      (prev.lines?.length ?? 0) === (next.lines?.length ?? 0) &&
      (prev.lines ?? []).every((ln, i) => {
        const o = next.lines![i];
        return ln.pv[0] === o.pv[0] && ln.score.cp === o.score.cp && ln.score.mate === o.score.mate;
      });
    if (!same) setPosition(k, next);
  };

  /** What a move is worth when searched on its own, seen from the position it is played in. */
  const scoreAfterMove = async (fen: string, uci: string, mover: 'w' | 'b'): Promise<VerifiedMove | null> => {
    let fenAfter: string;
    try {
      const chess = new Chess(fen);
      const mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if (!mv) return null;
      if (chess.isCheckmate()) return { score: { cp: null, mate: mover === 'w' ? 1 : -1 }, pv: [uci] };
      if (chess.isDraw() || chess.isStalemate()) return { score: { cp: 0, mate: null }, pv: [uci] };
      fenAfter = chess.fen();
    } catch {
      return null;
    }
    const ev = await evaluate(fenAfter, depth + verifyExtraDepth, 1);
    return { score: backUpScore(ev.score, false, mover), pv: [uci, ...ev.pv] };
  };

  /**
   * Position k's engine choice was only ever seen one ply shallower than the played move.
   * When the played move looks clearly worse than it, search that choice on its own first.
   */
  const verify = async (k: number) => {
    if (!checks || k < 0 || k + 1 >= n || !cur[k + 1]) return;
    const played = plies[k + 1].uci;
    if (!played) return;
    const mover = moverAt(k);
    const lossNow = () => {
      const playedScore = backUpScore(cur[k + 1].score, plies[k + 1].isCheckmate, mover);
      return scoreToMoverWinPct(cur[k].score, mover) - scoreToMoverWinPct(playedScore, mover);
    };
    for (let round = 0; round < 2; round++) {
      const best = cur[k].bestMove;
      if (!best || sameMove(best, played)) return;
      if (verified[k]?.has(best.toLowerCase())) break;
      if (lossNow() < verifyMinLoss) return;
      checkAbort();
      const v = await scoreAfterMove(plies[k].fen, best, mover);
      if (!v) break;
      (verified[k] ??= new Map()).set(best.toLowerCase(), v);
      recompute(k);
    }
    // Still clearly worse: look at the played move's own position again, deeper.
    if (
      recheckExtraDepth > 0 &&
      !rechecked[k + 1] &&
      raw[k + 1].bestMove &&
      !sameMove(cur[k].bestMove, played) &&
      lossNow() >= recheckMinLoss
    ) {
      checkAbort();
      rechecked[k + 1] = true;
      raw[k + 1] = await evaluate(plies[k + 1].fen, depth + recheckExtraDepth, 2);
      if (k + 2 < n && cur[k + 2]) recompute(k + 1);
      else setPosition(k + 1, raw[k + 1]);
      recompute(k);
    }
  };

  const finalizeMove = async (m: number) => {
    const node = plies[m];
    if (!node.uci || !node.color) return;
    await verify(m);
    recompute(m - 1);
    await verify(m - 1);
    const analysis = classifyMove({
      ply: node.ply,
      moverColor: node.color,
      playedUci: node.uci,
      evalBefore: cur[m - 1],
      evalAfter: cur[m],
      isCheckmateAfter: node.isCheckmate,
      fenBefore: plies[m - 1].fen,
      prevAnalysis: moveAnalyses[plies[m - 1].ply] ?? null,
      prevUci: plies[m - 1].uci ?? null,
      fromStandardStart,
    });
    moveAnalyses[node.ply] = analysis;
    onMoveAnalyzed?.(analysis);
  };

  for (let j = 0; j < n; j++) {
    checkAbort();
    const node = plies[j];
    let ev: PositionEval;
    if (node.isCheckmate) {
      // The side that just moved delivered checkmate.
      ev = terminalEval(depth, { cp: null, mate: node.color === 'w' ? 1 : -1 });
    } else if (node.isDraw) {
      ev = terminalEval(depth, { cp: 0, mate: null });
    } else {
      ev = await evaluate(node.fen, firstPassDepth(j, depth), FIRST_PASS_LINES);
    }
    raw[j] = ev;
    setPosition(j, ev);

    for (let k = j - 1; k >= Math.max(0, j - lookahead); k--) recompute(k);

    const m = j - lookahead + 1;
    if (m >= 1) await finalizeMove(m);
    if (j >= 1) onProgress?.(j, total);
  }

  // The last few moves: judged with whatever lies after them.
  for (let m = Math.max(1, n - lookahead + 1); m < n; m++) {
    checkAbort();
    await finalizeMove(m);
  }

  return { positionEvals, moveAnalyses };
}
