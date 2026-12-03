import type { MoveNode, MoveTree, ParsedGame } from '../types/chess';

export interface GameResult {
  /** "1-0", "0-1" or "½-½". */
  text: string;
  winner: 'w' | 'b' | null;
  /** True when the position on the board is checkmate (not a resignation or a flag). */
  mate: boolean;
}

/**
 * The game result to show at `node`, or null while the game is still going there. Checkmate and
 * drawn positions count anywhere in the tree; a resignation or a win on time only shows on the
 * last move of the game itself, read from the PGN result.
 */
export function gameResultAt(
  tree: MoveTree | null,
  node: MoveNode | null | undefined,
  game: ParsedGame | null
): GameResult | null {
  if (!node || node.ply === 0) return null;
  if (node.isCheckmate) {
    return { text: node.color === 'w' ? '1-0' : '0-1', winner: node.color, mate: true };
  }
  if (node.isDraw) return { text: '½-½', winner: null, mate: false };
  if (!tree || !game || !node.isMainline) return null;
  if (node.id !== tree.mainlineIds[tree.mainlineIds.length - 1]) return null;
  if (game.result === '1-0') return { text: '1-0', winner: 'w', mate: false };
  if (game.result === '0-1') return { text: '0-1', winner: 'b', mate: false };
  if (game.result === '1/2-1/2') return { text: '½-½', winner: null, mate: false };
  return null;
}
