import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { computeSlides } from '../boardAnim';

function play(moves: string[]): { fens: string[]; last: Array<{ from: string; to: string } | null> } {
  const chess = new Chess();
  const fens = [chess.fen()];
  const last: Array<{ from: string; to: string } | null> = [null];
  for (const san of moves) {
    const mv = chess.move(san);
    fens.push(chess.fen());
    last.push({ from: mv.from, to: mv.to });
  }
  return { fens, last };
}

describe('computeSlides', () => {
  it('slides the last move forwards when stepping ahead', () => {
    const g = play(['e4', 'e5', 'Nf3']);
    expect(
      computeSlides({ prevFen: g.fens[2], prevLastMove: g.last[2], fen: g.fens[3], lastMove: g.last[3] })
    ).toEqual([{ from: 'g1', to: 'f3' }]);
  });

  it('slides the undone piece backwards when stepping back, not the earlier move again', () => {
    const g = play(['e4', 'e5', 'Nf3']);
    expect(
      computeSlides({ prevFen: g.fens[3], prevLastMove: g.last[3], fen: g.fens[2], lastMove: g.last[2] })
    ).toEqual([{ from: 'f3', to: 'g1' }]);
  });

  it('moves the rook too when castling, forwards and backwards', () => {
    const g = play(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O']);
    const n = g.fens.length - 1;
    expect(
      computeSlides({ prevFen: g.fens[n - 1], prevLastMove: g.last[n - 1], fen: g.fens[n], lastMove: g.last[n] })
    ).toEqual([
      { from: 'e1', to: 'g1' },
      { from: 'h1', to: 'f1' },
    ]);
    expect(
      computeSlides({ prevFen: g.fens[n], prevLastMove: g.last[n], fen: g.fens[n - 1], lastMove: g.last[n - 1] })
    ).toEqual([
      { from: 'g1', to: 'e1' },
      { from: 'f1', to: 'h1' },
    ]);
  });

  it('treats a jump to an unrelated position as a forward slide of its last move', () => {
    const g = play(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    expect(
      computeSlides({ prevFen: g.fens[5], prevLastMove: g.last[5], fen: g.fens[1], lastMove: g.last[1] })
    ).toEqual([{ from: 'e2', to: 'e4' }]);
  });

  it('undoes an underpromotion', () => {
    const before = '8/4P1k1/8/8/8/8/8/4K3 w - - 0 1';
    const chess = new Chess(before);
    chess.move({ from: 'e7', to: 'e8', promotion: 'n' });
    expect(
      computeSlides({ prevFen: chess.fen(), prevLastMove: { from: 'e7', to: 'e8' }, fen: before, lastMove: null })
    ).toEqual([{ from: 'e8', to: 'e7' }]);
  });
});
