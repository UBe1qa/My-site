import { describe, expect, it } from 'vitest';
import { parsePgnToGame, SAMPLE_OPERA_PGN } from '../pgn';
import { gameResultAt } from '../result';
import { buildTreeFromPlies } from '../tree';

describe('gameResultAt', () => {
  it('shows 1-0 with a mate flag on a checkmating last move, nothing before it', () => {
    const game = parsePgnToGame(SAMPLE_OPERA_PGN);
    const tree = buildTreeFromPlies(game.plies);
    const ids = tree.mainlineIds;
    const last = tree.nodes[ids[ids.length - 1]];
    expect(gameResultAt(tree, last, game)).toEqual({ text: '1-0', winner: 'w', mate: true });
    expect(gameResultAt(tree, tree.nodes[ids[ids.length - 2]], game)).toBeNull();
    expect(gameResultAt(tree, tree.nodes[tree.rootId], game)).toBeNull();
  });

  it('reads a resignation from the PGN result on the last move only', () => {
    const game = parsePgnToGame('[Result "0-1"]\n\n1. f3 e5 2. a3 d5 0-1');
    const tree = buildTreeFromPlies(game.plies);
    const ids = tree.mainlineIds;
    expect(gameResultAt(tree, tree.nodes[ids[ids.length - 1]], game)).toEqual({
      text: '0-1',
      winner: 'b',
      mate: false,
    });
    expect(gameResultAt(tree, tree.nodes[ids[1]], game)).toBeNull();
  });
});
