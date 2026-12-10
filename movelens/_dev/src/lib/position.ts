import { Chess } from 'chess.js';
import type { ParsedGame } from '../types/chess';

/**
 * A position set up by hand or read from a picture: an 8x8 grid, row 0 = rank 8, col 0 = file a.
 * Each cell holds a FEN piece letter ('K', 'p', ...) or '' for an empty square.
 */
export type Grid = string[][];

export const EMPTY_PLACEMENT = '8/8/8/8/8/8/8/8';
export const START_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

const PIECE_LETTERS = new Set(['K', 'Q', 'R', 'B', 'N', 'P', 'k', 'q', 'r', 'b', 'n', 'p']);

export function placementToGrid(placement: string): Grid {
  const rows = placement.trim().split(' ')[0].split('/');
  const grid: Grid = [];
  for (let r = 0; r < 8; r++) {
    const row: string[] = [];
    for (const ch of rows[r] ?? '') {
      if (ch >= '1' && ch <= '8') {
        for (let k = 0; k < Number(ch); k++) row.push('');
      } else if (PIECE_LETTERS.has(ch)) {
        row.push(ch);
      }
    }
    while (row.length < 8) row.push('');
    grid.push(row.slice(0, 8));
  }
  return grid;
}

export function gridToPlacement(grid: Grid): string {
  return grid
    .map((row) => {
      let out = '';
      let empty = 0;
      for (const cell of row) {
        if (!cell) {
          empty++;
        } else {
          if (empty) out += String(empty);
          empty = 0;
          out += cell;
        }
      }
      if (empty) out += String(empty);
      return out;
    })
    .join('/');
}

/** Turn the board around (a picture taken from Black's side read as if White were at the bottom). */
export function rotateGrid(grid: Grid): Grid {
  return grid
    .slice()
    .reverse()
    .map((row) => row.slice().reverse());
}

/**
 * Castling rights a picture cannot tell us. Give the right whenever king and rook still stand on
 * their home squares; that is what almost every set-up position means.
 */
export function inferCastling(grid: Grid): string {
  let rights = '';
  const w = grid[7];
  const b = grid[0];
  if (w[4] === 'K') {
    if (w[7] === 'R') rights += 'K';
    if (w[0] === 'R') rights += 'Q';
  }
  if (b[4] === 'k') {
    if (b[7] === 'r') rights += 'k';
    if (b[0] === 'r') rights += 'q';
  }
  return rights || '-';
}

export function gridToFen(grid: Grid, turn: 'w' | 'b'): string {
  return `${gridToPlacement(grid)} ${turn} ${inferCastling(grid)} - 0 1`;
}

export type PositionProblem =
  | 'whiteKing'
  | 'blackKing'
  | 'pawnOnEdge'
  | 'tooMany'
  | 'waitingSideInCheck';

/** What stops a position from being analysed. An empty list means it is fine. */
export function checkPosition(grid: Grid, turn: 'w' | 'b'): PositionProblem[] {
  const problems: PositionProblem[] = [];
  let wk = 0;
  let bk = 0;
  let white = 0;
  let black = 0;
  let wp = 0;
  let bp = 0;
  grid.forEach((row, r) =>
    row.forEach((cell) => {
      if (!cell) return;
      if (cell === 'K') wk++;
      if (cell === 'k') bk++;
      if (cell === 'P') wp++;
      if (cell === 'p') bp++;
      if (cell === cell.toUpperCase()) white++;
      else black++;
      if ((cell === 'P' || cell === 'p') && (r === 0 || r === 7)) {
        if (!problems.includes('pawnOnEdge')) problems.push('pawnOnEdge');
      }
    })
  );
  if (wk !== 1) problems.push('whiteKing');
  if (bk !== 1) problems.push('blackKing');
  if (white > 16 || black > 16 || wp > 8 || bp > 8) problems.push('tooMany');
  if (problems.length) return problems;

  // The side that is NOT to move must not be in check (it would mean its king can be taken).
  const other = turn === 'w' ? 'b' : 'w';
  try {
    const probe = new Chess(`${gridToPlacement(grid)} ${other} - - 0 1`, { skipValidation: true });
    if (probe.inCheck()) problems.push('waitingSideInCheck');
  } catch {
    problems.push('waitingSideInCheck');
  }
  return problems;
}

/** A ParsedGame with no moves: the analysis board opens on this position. */
export function positionToGame(fen: string, meta?: { white?: string; black?: string }): ParsedGame {
  const chess = new Chess(fen);
  const pgn = `[Event "Position"]\n[SetUp "1"]\n[FEN "${fen}"]\n[Result "*"]\n\n*`;
  return {
    id: `position-${Date.now()}`,
    source: 'position',
    pgn,
    white: meta?.white ?? 'White',
    black: meta?.black ?? 'Black',
    result: '*',
    date: '',
    plies: [
      {
        ply: 0,
        fen: chess.fen(),
        san: null,
        uci: null,
        from: null,
        to: null,
        color: null,
        moveNumber: 0,
        clock: null,
        inCheck: chess.inCheck(),
        isCheckmate: chess.isCheckmate(),
        isDraw: chess.isDraw(),
      },
    ],
  };
}
