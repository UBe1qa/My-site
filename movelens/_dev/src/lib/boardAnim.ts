import { Chess } from 'chess.js';

/** A piece that now stands on `to` and should slide in from `from`. */
export interface SlideSpec {
  from: string;
  to: string;
}

interface SquareMove {
  from: string;
  to: string;
}

/** Piece placement + side to move: enough to tell whether two FENs are the same position. */
function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 2).join(' ');
}

const PROMOTIONS = ['q', 'n', 'r', 'b'] as const;

/**
 * Decide which pieces slide when the board goes from one position to another.
 *
 * - Stepping back one move: the piece slides backwards (to -> from), so the move looks undone
 *   instead of the earlier move being replayed.
 * - Any other change: the last move slides forwards (from -> to).
 * - Castling moves the rook as well, in both directions.
 */
export function computeSlides(input: {
  prevFen: string | null;
  prevLastMove: SquareMove | null;
  fen: string;
  lastMove: SquareMove | null;
}): SlideSpec[] {
  const { prevFen, prevLastMove, fen, lastMove } = input;

  if (prevFen && prevLastMove && prevFen !== fen) {
    const target = positionKey(prevFen);
    for (const promotion of PROMOTIONS) {
      try {
        const chess = new Chess(fen);
        const mv = chess.move({ from: prevLastMove.from, to: prevLastMove.to, promotion });
        if (!mv || positionKey(chess.fen()) !== target) continue;

        const slides: SlideSpec[] = [{ from: mv.to, to: mv.from }];
        const rank = mv.from[1];
        if (mv.flags.includes('k')) slides.push({ from: `f${rank}`, to: `h${rank}` });
        else if (mv.flags.includes('q')) slides.push({ from: `d${rank}`, to: `a${rank}` });
        return slides;
      } catch {
        // not legal here, so this is not an undo of the previous move
        break;
      }
    }
  }

  if (!lastMove) return [];

  const slides: SlideSpec[] = [{ from: lastMove.from, to: lastMove.to }];
  const fileJump = lastMove.to.charCodeAt(0) - lastMove.from.charCodeAt(0);
  if (lastMove.from[0] === 'e' && Math.abs(fileJump) === 2 && lastMove.from[1] === lastMove.to[1]) {
    try {
      const piece = new Chess(fen).get(lastMove.to as never);
      if (piece && piece.type === 'k') {
        const rank = lastMove.to[1];
        slides.push(
          fileJump > 0 ? { from: `h${rank}`, to: `f${rank}` } : { from: `a${rank}`, to: `d${rank}` }
        );
      }
    } catch {
      // ignore unreadable FEN
    }
  }
  return slides;
}
