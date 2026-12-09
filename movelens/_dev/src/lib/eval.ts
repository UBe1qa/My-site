import { Chess } from 'chess.js';
import type {
  EngineScore,
  GameSummary,
  MoveAnalysis,
  MoveClassification,
  PlyNode,
  PositionEval,
  SideSummary,
} from '../types/chess';

/**
 * Convert White-perspective engine score into White's winning probability (0..100).
 * Uses the Lichess calibrated sigmoid formula.
 */
export function scoreToWhiteWinPct(score: EngineScore): number {
  if (score.mate !== null) {
    if (score.mate > 0) return 100;
    if (score.mate < 0) return 0;
    return 50;
  }
  const cp = score.cp ?? 0;
  const clamped = Math.max(-1500, Math.min(1500, cp));
  const win = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  return Math.max(0, Math.min(100, win));
}

export function scoreToMoverWinPct(score: EngineScore, moverColor: 'w' | 'b'): number {
  const whiteWin = scoreToWhiteWinPct(score);
  return moverColor === 'w' ? whiteWin : 100 - whiteWin;
}

/**
 * Normalize raw score into a bounded value for the vertical EvalBar (0..100, 50 = equal).
 */
export function scoreToBarPercent(score: EngineScore | null | undefined): number {
  if (!score) return 50;
  if (score.mate !== null) {
    return score.mate > 0 ? 97 : 3;
  }
  const winPct = scoreToWhiteWinPct(score);
  return Math.max(4, Math.min(96, winPct));
}

/**
 * Human-readable evaluation string from White's perspective (e.g. "+1.4", "-0.8", "M3").
 */
export function formatScore(score: EngineScore | null | undefined): string {
  if (!score) return '0.0';
  if (score.mate !== null) {
    const sign = score.mate > 0 ? '' : '-';
    return `${sign}M${Math.abs(score.mate)}`;
  }
  const cp = score.cp ?? 0;
  if (Math.abs(cp) < 5) return '0.0';
  const roundedTenths = Math.round(Math.abs(cp) / 10) / 10;
  const sign = cp > 0 ? '+' : '-';
  return `${sign}${roundedTenths.toFixed(1)}`;
}

/**
 * Convert Win% loss (0..100) into move accuracy (0..100).
 */
export function winLossToAccuracy(winLoss: number): number {
  const loss = Math.max(0, winLoss);
  const raw = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/**
 * True when the played move gives up material on purpose: the moved piece (knight or bigger)
 * can be taken on its new square for a net loss of at least 2 points, even counting one recapture.
 */
export function isSacrifice(fenBefore: string, uci: string): boolean {
  try {
    const chess = new Chess(fenBefore);
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const moved = chess.get(from as never);
    if (!moved || moved.type === 'p' || moved.type === 'k') return false;
    const mv = chess.move({ from, to, promotion: uci[4] ?? 'q' });
    if (!mv) return false;
    const movedValue = PIECE_VALUE[moved.type];
    const gained = mv.captured ? PIECE_VALUE[mv.captured] : 0;
    if (gained >= movedValue) return false;

    let worstNet = 0;
    for (const reply of chess.moves({ verbose: true })) {
      if (reply.to !== to || !reply.captured) continue;
      const attackerValue = PIECE_VALUE[reply.piece];
      chess.move(reply);
      const canRecapture = chess
        .moves({ verbose: true })
        .some((m) => m.to === to && Boolean(m.captured));
      chess.undo();
      const net = movedValue - gained - (canRecapture ? attackerValue : 0);
      if (net > worstNet) worstNet = net;
    }
    return worstNet >= 2;
  } catch {
    return false;
  }
}

/** 2 = winning, 1 = unclear, 0 = losing (mover's winning chance in %). */
function outcomeBand(winPct: number): number {
  return winPct >= 70 ? 2 : winPct >= 30 ? 1 : 0;
}

/**
 * Classify a move given pre-move eval, post-move eval, played UCI, and ply index.
 * `fenBefore` enables the sacrifice check (brilliant); `prevAnalysis` (the opponent's move just
 * before) enables "miss"; MultiPV lines in `evalBefore` enable the only-move check (great).
 */
export function classifyMove(params: {
  ply: number;
  moverColor: 'w' | 'b';
  playedUci: string;
  evalBefore: PositionEval;
  evalAfter: PositionEval;
  isCheckmateAfter: boolean;
  fenBefore?: string;
  prevAnalysis?: MoveAnalysis | null;
  prevUci?: string | null;
  /** False when the game starts from a set-up position: then no move is opening theory. */
  fromStandardStart?: boolean;
}): MoveAnalysis {
  const {
    ply,
    moverColor,
    playedUci,
    evalBefore,
    evalAfter,
    isCheckmateAfter,
    fenBefore,
    prevAnalysis,
    prevUci,
    fromStandardStart = true,
  } = params;

  const winPctBefore = scoreToMoverWinPct(evalBefore.score, moverColor);
  const winPctAfter = isCheckmateAfter
    ? 100
    : scoreToMoverWinPct(evalAfter.score, moverColor);

  const isTopMove =
    evalBefore.bestMove !== null &&
    evalBefore.bestMove.toLowerCase() === playedUci.toLowerCase();

  const winLoss = isTopMove ? 0 : Math.max(0, winPctBefore - winPctAfter);
  const accuracy = winLossToAccuracy(winLoss);

  let classification: MoveClassification;
  if (fromStandardStart && ply <= 6 && winLoss <= 2.5) {
    classification = 'book';
  } else if (isTopMove || isCheckmateAfter || winLoss <= 1.2) {
    classification = 'best';
    // The best move other than the one played (after the game analysis reorders lines, the played
    // move can sit in either slot).
    const secondLine = evalBefore.lines?.find(
      (l) => l.pv[0] && l.pv[0].toLowerCase() !== playedUci.toLowerCase()
    );
    const secondWinPct = secondLine ? scoreToMoverWinPct(secondLine.score, moverColor) : null;
    const isRecapture =
      Boolean(prevUci) && prevUci!.slice(2, 4) === playedUci.slice(2, 4);
    const matesAfter =
      isCheckmateAfter ||
      (evalAfter.score.mate !== null &&
        (moverColor === 'w' ? evalAfter.score.mate > 0 : evalAfter.score.mate < 0));
    const secondAlsoMates =
      secondLine != null &&
      secondLine.score.mate !== null &&
      (moverColor === 'w' ? secondLine.score.mate > 0 : secondLine.score.mate < 0);
    // A sacrifice counts when the game was not already decided, or when it forces mate where
    // nothing else does.
    const sacrificeMatters = winPctBefore < 97 || (matesAfter && !secondAlsoMates);
    if (
      fenBefore &&
      winPctAfter >= 45 &&
      sacrificeMatters &&
      isSacrifice(fenBefore, playedUci)
    ) {
      classification = 'brilliant';
    } else if (
      secondWinPct !== null &&
      !isRecapture &&
      // Mate in one is easy to see; "the only move" is for moves that take finding.
      !isCheckmateAfter &&
      winPctAfter >= 40 &&
      winPctAfter - secondWinPct >= 15 &&
      // ...and only when the next best move would have changed the result: from winning to
      // unclear, or from holding to losing. Winning a lot instead of a bit less is just "best".
      outcomeBand(secondWinPct) < outcomeBand(winPctAfter)
    ) {
      classification = 'great';
    }
  } else if (winLoss <= 3.5) {
    classification = 'excellent';
  } else if (winLoss <= 6.5) {
    classification = 'good';
  } else if (winLoss <= 12) {
    classification = 'inaccuracy';
  } else if (winLoss <= 22) {
    classification = 'mistake';
  } else {
    classification = 'blunder';
  }

  // Miss: the opponent just erred, and this move hands most of that gift back
  // (but does not make things worse than before their error — that would stay a blunder etc.).
  if (
    prevAnalysis &&
    (prevAnalysis.classification === 'mistake' || prevAnalysis.classification === 'blunder') &&
    (classification === 'inaccuracy' || classification === 'mistake' || classification === 'blunder')
  ) {
    const beforeTheirError = 100 - prevAnalysis.winPctBefore;
    const gift = winPctBefore - beforeTheirError;
    const keptOfGift = winPctAfter - beforeTheirError;
    if (gift >= 10 && winPctBefore >= 55 && keptOfGift <= gift * 0.4 && keptOfGift >= -5) {
      classification = 'miss';
    }
  }

  return {
    ply,
    evalBefore,
    evalAfter,
    winPctBefore,
    winPctAfter,
    winLoss,
    accuracy,
    classification,
    bestMoveUci: evalBefore.bestMove,
    bestMoveSan: evalBefore.bestMoveSan,
  };
}

export function emptyCounts(): Record<MoveClassification, number> {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

/**
 * Game accuracy, Lichess-style (volatility-weighted mean + harmonic mean of move accuracies) so that
 * one blunder costs much more than in a plain average. Mix, harmonic floor and offset were fitted to
 * 23 of the user's Chess.com games with published accuracies (2026-12-02, Stockfish 19 lite depth 14):
 * plain average was +14 points too generous (RMSE 16); this is +1.3 (RMSE 7.8, median miss 4.9).
 * Re-fit with `npx vite-node tools/calibrate.ts <games.json>`.
 */
export function gameAccuracy(moveAccs: number[], weights: number[]): number {
  if (moveAccs.length === 0) return 0;
  let wSum = 0;
  let wAcc = 0;
  let harmonicDen = 0;
  for (let i = 0; i < moveAccs.length; i++) {
    const w = weights[i] ?? 1;
    wSum += w;
    wAcc += w * moveAccs[i];
    harmonicDen += 1 / Math.max(moveAccs[i], 10);
  }
  const weighted = wAcc / wSum;
  const harmonic = moveAccs.length / harmonicDen;
  const mixed = 0.3 * weighted + 0.7 * harmonic - 3;
  return Math.round(Math.max(0, Math.min(100, mixed)) * 10) / 10;
}

/** Volatility weight per move: std-dev of White win% in a sliding window around it (Lichess). */
function volatilityWeights(whiteWin: number[], moveCount: number): number[] {
  const size = Math.max(2, Math.min(8, Math.floor(whiteWin.length / 10)));
  const windows: number[][] = [];
  const firstWindow = whiteWin.slice(0, size);
  for (let i = 0; i < Math.min(size, whiteWin.length) - 2; i++) windows.push(firstWindow);
  for (let i = 0; i + size <= whiteWin.length; i++) windows.push(whiteWin.slice(i, i + size));
  const weights: number[] = [];
  for (let i = 0; i < moveCount; i++) {
    const win = windows[i] ?? windows[windows.length - 1] ?? [50];
    const mean = win.reduce((a, b) => a + b, 0) / win.length;
    const sd = Math.sqrt(win.reduce((a, b) => a + (b - mean) ** 2, 0) / win.length);
    weights.push(Math.max(0.5, Math.min(12, sd)));
  }
  return weights;
}

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

/** Which third of the game a move number falls in (fixed cut-offs: 12 and 30). */
export function phaseOfMoveNumber(moveNumber: number): GamePhase {
  return moveNumber <= 12 ? 'opening' : moveNumber <= 30 ? 'middlegame' : 'endgame';
}

/**
 * The badge a candidate move would earn if it were played: how much winning chance it gives up
 * against the engine's first choice. Same cut-offs as classifyMove, without the special classes.
 */
export function classifyCandidate(
  best: EngineScore,
  candidate: EngineScore,
  moverColor: 'w' | 'b',
  isFirst: boolean
): MoveClassification {
  if (isFirst) return 'best';
  // An alternative that still gets the mover mated is never dressed up as a fine move.
  const mate = candidate.mate;
  const getsMated =
    mate !== null && mate !== undefined && (moverColor === 'w' ? mate < 0 : mate > 0);
  const loss = Math.max(
    0,
    scoreToMoverWinPct(best, moverColor) - scoreToMoverWinPct(candidate, moverColor)
  );
  if (getsMated && loss <= 6.5) {
    // Walking into a forced mate that the best move avoids is never "good", however lost it was.
    const bestMate = best.mate;
    const bestGetsMated =
      bestMate !== null && bestMate !== undefined && (moverColor === 'w' ? bestMate < 0 : bestMate > 0);
    return bestGetsMated ? 'good' : 'inaccuracy';
  }
  if (loss <= 1.2) return 'best';
  if (loss <= 3.5) return 'excellent';
  if (loss <= 6.5) return 'good';
  if (loss <= 12) return 'inaccuracy';
  if (loss <= 22) return 'mistake';
  return 'blunder';
}

const RATING_POINTS: Array<[number, number]> = [
  [0, 250],
  [40, 450],
  [55, 700],
  [65, 950],
  [72, 1150],
  [79, 1450],
  [85, 1650],
  [91, 1800],
  [95, 2150],
  [98, 2550],
  [100, 2850],
];

/**
 * Rough "level this game was played at" from accuracy (piecewise-linear, rounded to 50).
 * Calibrated loosely against Chess.com game ratings; it is an estimate, not a rating.
 */
export function estimateRatingFromAccuracy(accuracy: number, moves: number): number | null {
  if (moves < 6) return null;
  const a = Math.max(0, Math.min(100, accuracy));
  for (let i = 1; i < RATING_POINTS.length; i++) {
    const [x1, y1] = RATING_POINTS[i];
    const [x0, y0] = RATING_POINTS[i - 1];
    if (a <= x1) {
      const y = y0 + ((a - x0) / (x1 - x0)) * (y1 - y0);
      return Math.round(y / 50) * 50;
    }
  }
  return RATING_POINTS[RATING_POINTS.length - 1][1];
}

/**
 * Summarize game accuracy and move classification counts for both sides.
 */
export function computeGameSummary(
  plies: PlyNode[],
  analyses: Record<number, MoveAnalysis>
): GameSummary {
  const whiteAccs: number[] = [];
  const blackAccs: number[] = [];
  const whitePhase = { opening: [] as number[], middlegame: [] as number[], endgame: [] as number[] };
  const blackPhase = { opening: [] as number[], middlegame: [] as number[], endgame: [] as number[] };
  const whiteCounts = emptyCounts();
  const blackCounts = emptyCounts();

  let analyzedPlies = 0;
  const whiteWin: number[] = [];
  const whiteIdx: number[] = [];
  const blackIdx: number[] = [];

  for (const node of plies) {
    if (node.ply === 0 || !node.color) continue;
    const analysis = analyses[node.ply];
    if (!analysis) continue;
    analyzedPlies++;
    const toWhite = (v: number) => (node.color === 'w' ? v : 100 - v);
    if (whiteWin.length === 0) whiteWin.push(toWhite(analysis.winPctBefore));
    whiteWin.push(toWhite(analysis.winPctAfter));
    (node.color === 'w' ? whiteIdx : blackIdx).push(whiteWin.length - 2);

    const phaseKey = phaseOfMoveNumber(node.moveNumber);

    if (node.color === 'w') {
      whiteAccs.push(analysis.accuracy);
      whitePhase[phaseKey].push(analysis.accuracy);
      whiteCounts[analysis.classification]++;
    } else {
      blackAccs.push(analysis.accuracy);
      blackPhase[phaseKey].push(analysis.accuracy);
      blackCounts[analysis.classification]++;
    }
  }

  const avg = (arr: number[]): number => {
    if (arr.length === 0) return 0;
    const sum = arr.reduce((a, b) => a + b, 0);
    return Math.round((sum / arr.length) * 10) / 10;
  };

  const avgOrNull = (arr: number[]): number | null => (arr.length === 0 ? null : avg(arr));
  const allWeights = volatilityWeights(whiteWin, Math.max(0, whiteWin.length - 1));
  const whiteAccuracy = gameAccuracy(whiteAccs, whiteIdx.map((i) => allWeights[i]));
  const blackAccuracy = gameAccuracy(blackAccs, blackIdx.map((i) => allWeights[i]));

  const white: SideSummary = {
    accuracy: whiteAccuracy,
    estimatedRating: estimateRatingFromAccuracy(whiteAccuracy, whiteAccs.length),
    counts: whiteCounts,
    phases: {
      opening: avgOrNull(whitePhase.opening),
      middlegame: avgOrNull(whitePhase.middlegame),
      endgame: avgOrNull(whitePhase.endgame),
    },
  };
  const black: SideSummary = {
    accuracy: blackAccuracy,
    estimatedRating: estimateRatingFromAccuracy(blackAccuracy, blackAccs.length),
    counts: blackCounts,
    phases: {
      opening: avgOrNull(blackPhase.opening),
      middlegame: avgOrNull(blackPhase.middlegame),
      endgame: avgOrNull(blackPhase.endgame),
    },
  };

  return {
    white,
    black,
    analyzedPlies,
    totalPlies: Math.max(0, plies.length - 1),
  };
}

/**
 * Convert UCI move list from a starting FEN into SAN moves (best effort).
 */
export function uciListToSan(fen: string, uciMoves: string[], maxMoves = 6): string[] {
  try {
    const chess = new Chess(fen);
    const result: string[] = [];
    for (let i = 0; i < Math.min(uciMoves.length, maxMoves); i++) {
      const uci = uciMoves[i];
      if (!uci || uci.length < 4) break;
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      const promotion = uci.length >= 5 ? uci[4] : undefined;
      const move = chess.move({ from, to, promotion });
      if (!move) break;
      result.push(move.san);
    }
    return result;
  } catch {
    return [];
  }
}

export function uciToSan(fen: string, uci: string | null): string | null {
  if (!uci) return null;
  const list = uciListToSan(fen, [uci], 1);
  return list[0] ?? null;
}

/**
 * Convert a single engine score reported from side-to-move's perspective into White's perspective.
 */
export function normalizeScoreToWhite(
  rawScore: EngineScore,
  sideToMove: 'w' | 'b'
): EngineScore {
  if (sideToMove === 'w') return rawScore;
  return {
    cp: rawScore.cp !== null ? -rawScore.cp : null,
    mate: rawScore.mate !== null ? -rawScore.mate : null,
  };
}

/** Medal palette (MoveBadge). `bg` is the pill background; board squares use `color` at ~50%. */
export const CLASSIFICATION_META: Record<
  MoveClassification,
  { symbol: string; color: string; bg: string }
> = {
  book: { symbol: 'B', color: '#B9895A', bg: 'rgba(185, 137, 90, 0.16)' },
  brilliant: { symbol: '!!', color: '#16C2B0', bg: 'rgba(22, 194, 176, 0.16)' },
  great: { symbol: '!', color: '#3B82F6', bg: 'rgba(59, 130, 246, 0.16)' },
  best: { symbol: '★', color: '#2FBF64', bg: 'rgba(47, 191, 100, 0.16)' },
  excellent: { symbol: '▲', color: '#86C232', bg: 'rgba(134, 194, 50, 0.16)' },
  good: { symbol: '✓', color: '#7D8CA3', bg: 'rgba(125, 140, 163, 0.16)' },
  inaccuracy: { symbol: '?!', color: '#F0B400', bg: 'rgba(240, 180, 0, 0.16)' },
  mistake: { symbol: '?', color: '#F57C1F', bg: 'rgba(245, 124, 31, 0.16)' },
  miss: { symbol: '✕', color: '#E2457B', bg: 'rgba(226, 69, 123, 0.16)' },
  blunder: { symbol: '??', color: '#E5393A', bg: 'rgba(229, 57, 58, 0.16)' },
};

/**
 * One position shows one engine result. The stored review result stays until the live search of
 * the same position is at least as deep, or has finished; from then on the live result is shown.
 * The score on the bar, the best-move arrow and the candidate lines all read the result this
 * returns, so the position's score always equals its best candidate's score.
 */
export function pickShownEval(
  stored: PositionEval | null | undefined,
  live: PositionEval | null | undefined,
  liveDone: boolean
): PositionEval | null {
  if (!stored) return live ?? null;
  if (!live || !live.lines || live.lines.length === 0) return stored;
  return liveDone || live.depth >= stored.depth ? live : stored;
}
