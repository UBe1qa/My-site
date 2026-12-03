import { Chess } from 'chess.js';
import type { Locale, MoveAnalysis, MoveNode, PieceType } from '../types/chess';
import { classificationComment } from '../i18n';

const PIECE_NAME_KO: Record<PieceType, string> = {
  p: '폰',
  n: '나이트',
  b: '비숍',
  r: '룩',
  q: '퀸',
  k: '킹',
};

const PIECE_NAME_EN: Record<PieceType, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const PIECE_VAL: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

function pieceName(p: PieceType, locale: Locale): string {
  return locale === 'ko' ? PIECE_NAME_KO[p] : PIECE_NAME_EN[p];
}

function koObj(word: string): string {
  // Choose 을/를 based on Korean final consonant
  const last = word.charCodeAt(word.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return `${word}를`;
  const hasJong = (last - 0xac00) % 28 !== 0;
  return `${word}${hasJong ? '을' : '를'}`;
}

function inspectMoveCapture(fen: string, uci: string | null): { captured: PieceType | null; san: string | null; isCheck: boolean; isMate: boolean } {
  if (!uci || uci.length < 4) return { captured: null, san: null, isCheck: false, isMate: false };
  try {
    const c = new Chess(fen);
    const mv = c.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length >= 5 ? uci[4] : undefined,
    });
    if (!mv) return { captured: null, san: null, isCheck: false, isMate: false };
    return {
      captured: (mv.captured as PieceType | undefined) ?? null,
      san: mv.san,
      isCheck: c.inCheck(),
      isMate: c.isCheckmate(),
    };
  } catch {
    return { captured: null, san: null, isCheck: false, isMate: false };
  }
}

/**
 * Generate a concrete, tactical explanation for why a move was strong or weak.
 */
export function buildTacticalExplanation(params: {
  locale: Locale;
  node: MoveNode;
  parentFen: string;
  analysis: MoveAnalysis;
}): string {
  const { locale, node, parentFen, analysis } = params;
  const mover = node.color ?? 'w';
  const before = analysis.evalBefore.score;
  const after = analysis.evalAfter.score;
  const cls = analysis.classification;
  // A sentence about something going wrong only fits a move that was marked as going wrong.
  const isError = cls === 'blunder' || cls === 'mistake' || cls === 'inaccuracy' || cls === 'miss';

  // 1. Delivered checkmate
  if (node.isCheckmate) {
    return locale === 'ko'
      ? '체크메이트로 경기를 끝내는 결정타입니다.'
      : 'Checkmate! A decisive finish to the game.';
  }

  // 2. Allowed forced checkmate to opponent
  const oppMateAfter =
    after.mate !== null &&
    ((mover === 'w' && after.mate < 0) || (mover === 'b' && after.mate > 0));
  const oppMateBefore =
    before.mate !== null &&
    ((mover === 'w' && before.mate < 0) || (mover === 'b' && before.mate > 0));

  if (isError && oppMateAfter && !oppMateBefore && after.mate !== null) {
    const m = Math.abs(after.mate);
    return locale === 'ko'
      ? `상대에게 ${m}수 체크메이트를 허용하는 치명적인 수입니다.`
      : `Allows your opponent a forced checkmate in ${m}.`;
  }

  // 3. Missed forced checkmate
  const myMateBefore =
    before.mate !== null &&
    ((mover === 'w' && before.mate > 0) || (mover === 'b' && before.mate > 0 ? false : before.mate < 0));
  const myMateAfter =
    after.mate !== null &&
    ((mover === 'w' && after.mate > 0) || (mover === 'b' && after.mate < 0));

  if (isError && myMateBefore && !myMateAfter && analysis.bestMoveSan) {
    return locale === 'ko'
      ? `${analysis.bestMoveSan}로 이어지는 체크메이트 기회를 놓쳤습니다.`
      : `Missed a forced checkmate starting with ${analysis.bestMoveSan}.`;
  }

  // 4. For inaccuracy / mistake / blunder, inspect concrete tactical consequences
  if (isError) {
    // Check if opponent's immediate engine reply wins a valuable piece
    const oppReply = inspectMoveCapture(node.fen, analysis.evalAfter.bestMove);
    if (oppReply.captured && oppReply.san && PIECE_VAL[oppReply.captured] >= 3) {
      const pname = pieceName(oppReply.captured, locale);
      return locale === 'ko'
        ? `상대가 ${oppReply.san}로 ${koObj(pname)} 따낼 수 있게 허용합니다.`
        : `Allows ${oppReply.san}, losing your ${pname}.`;
    }

    // Check if the missed best move would have won a piece
    const missedBest = inspectMoveCapture(parentFen, analysis.bestMoveUci);
    if (missedBest.captured && missedBest.san && PIECE_VAL[missedBest.captured] >= 3) {
      const pname = pieceName(missedBest.captured, locale);
      return locale === 'ko'
        ? `${missedBest.san}로 상대 ${koObj(pname)} 잡을 수 있는 기회를 놓쳤습니다.`
        : `Missed a chance to win a ${pname} with ${missedBest.san}.`;
    }

    if (oppReply.isCheck && oppReply.san && cls === 'blunder') {
      return locale === 'ko'
        ? `상대의 강력한 체크(${oppReply.san})를 허용해 형세가 크게 무너집니다.`
        : `Allows a crushing check (${oppReply.san}) that collapses your position.`;
    }

    if (analysis.bestMoveSan) {
      if (cls === 'blunder') {
        return locale === 'ko'
          ? `승률이 크게 떨어지는 실수입니다. ${analysis.bestMoveSan}가 훨씬 안전했습니다.`
          : `A critical drop in evaluation. ${analysis.bestMoveSan} was much stronger.`;
      }
      if (cls === 'mistake') {
        return locale === 'ko'
          ? `주도권을 내주는 실수입니다. 대신 ${analysis.bestMoveSan}를 고려해 보세요.`
          : `Gives away the initiative. Consider ${analysis.bestMoveSan} instead.`;
      }
      return locale === 'ko'
        ? `조금 아쉬운 수입니다. ${analysis.bestMoveSan}로 더 정교하게 이어갈 수 있었습니다.`
        : `Slightly imprecise. ${analysis.bestMoveSan} kept a sharper edge.`;
    }
  }

  // 5. Positive moves with concrete context
  if (cls === 'brilliant' || cls === 'great') {
    return locale === 'ko'
      ? cls === 'brilliant'
        ? '기물을 내주면서도 가장 강한 수를 찾았어요.'
        : '이 수 말고는 모두 크게 나빠지는 국면에서 유일한 수를 찾았어요.'
      : cls === 'brilliant'
      ? 'Gives up material and is still the strongest move.'
      : 'The only move that holds — everything else is much worse.';
  }
  if (cls === 'best' || cls === 'excellent') {
    if (node.isCastle) {
      return locale === 'ko'
        ? '킹을 안전하게 피신시키고 룩을 연결하는 정확한 캐슬링입니다.'
        : 'Strong castling — secures the king and connects the rooks.';
    }
    if (node.isCapture) {
      return locale === 'ko'
        ? '유리한 기물 교환으로 주도권을 확실히 잡는 수입니다.'
        : 'Accurate capture that maintains or increases your advantage.';
    }
    if (node.inCheck) {
      return locale === 'ko'
        ? '상대 킹을 강하게 압박하는 정확한 체크입니다.'
        : 'Sharp check that keeps maximum pressure on the opponent.';
    }
  }

  return classificationComment(locale, cls);
}
