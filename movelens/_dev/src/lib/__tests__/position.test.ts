import { describe, expect, it } from 'vitest';
import {
  START_PLACEMENT,
  checkPosition,
  gridToFen,
  gridToPlacement,
  inferCastling,
  placementToGrid,
  positionToGame,
  rotateGrid,
} from '../position';
import { parsePgnToGame } from '../pgn';

// The broadcast frame the feature was asked for (World Championship 2026, round 13, after 30.Kg2).
const WCC = 'r1q3k1/5p2/4p1pp/p2pP3/6P1/bP1Q1N1P/P4PK1/4R3';

describe('position set-up', () => {
  it('turns a placement into a grid and back', () => {
    expect(gridToPlacement(placementToGrid(WCC))).toBe(WCC);
    expect(gridToPlacement(placementToGrid(START_PLACEMENT))).toBe(START_PLACEMENT);
    expect(placementToGrid(WCC)[7][4]).toBe('R'); // e1
    expect(placementToGrid(WCC)[0][6]).toBe('k'); // g8
  });

  it('rotating twice gives the same board', () => {
    const g = placementToGrid(WCC);
    expect(gridToPlacement(rotateGrid(rotateGrid(g)))).toBe(WCC);
    expect(rotateGrid(g)[0][3]).toBe('R'); // e1 lands on d8's spot when the board is turned
  });

  it('gives castling only where king and rook are home', () => {
    expect(inferCastling(placementToGrid(START_PLACEMENT))).toBe('KQkq');
    expect(inferCastling(placementToGrid(WCC))).toBe('-');
  });

  it('finds what stops a position from being analysed', () => {
    expect(checkPosition(placementToGrid(WCC), 'b')).toEqual([]);
    expect(checkPosition(placementToGrid('8/8/8/8/8/8/8/8'), 'w')).toEqual(['whiteKing', 'blackKing']);
    expect(checkPosition(placementToGrid('4k3/8/8/8/8/8/8/P3K3'), 'w')).toContain('pawnOnEdge');
    // Black king in check from the rook; it cannot be White to move.
    expect(checkPosition(placementToGrid('4k3/8/8/8/8/8/8/4RK2'), 'w')).toEqual(['waitingSideInCheck']);
    expect(checkPosition(placementToGrid('4k3/8/8/8/8/8/8/4RK2'), 'b')).toEqual([]);
  });

  it('opens a position as a game with no moves, and a shared link opens it again', () => {
    const fen = gridToFen(placementToGrid(WCC), 'b');
    const game = positionToGame(fen);
    expect(game.source).toBe('position');
    expect(game.plies).toHaveLength(1);
    expect(game.plies[0].fen).toBe(fen);

    const again = parsePgnToGame(game.pgn, { source: 'pgn' });
    expect(again.source).toBe('position');
    expect(again.plies).toHaveLength(1);
    expect(again.plies[0].fen).toBe(fen);
  });

  it('still refuses a game record with no moves and no position', () => {
    expect(() => parsePgnToGame('[Event "x"]\n\n*')).toThrow();
  });
});
