import React, { useMemo } from 'react';
import type { BoardThemeId } from '../types/chess';
import { BOARD_THEMES } from './ChessBoard';
import { ChessPiece, type PieceCode } from './ChessPieces';

interface MiniBoardProps {
  fen: string;
  theme: BoardThemeId;
  orientation?: 'w' | 'b';
  /** Squares of the move that led here; both are tinted with `tint`. */
  from?: string | null;
  to?: string | null;
  tint?: string;
}

const FILES = 'abcdefgh';

/** A small, static diagram of a position: no interaction, no coordinates. */
export const MiniBoard: React.FC<MiniBoardProps> = React.memo(
  ({ fen, theme, orientation = 'w', from, to, tint }) => {
    const palette = BOARD_THEMES[theme] ?? BOARD_THEMES.forest;
    const cells = useMemo(() => {
      const rows = fen.split(' ')[0].split('/');
      const out: Array<{ sq: string; piece: PieceCode | null; light: boolean }> = [];
      for (let r = 0; r < 8; r++) {
        let file = 0;
        for (const ch of rows[r] ?? '') {
          if (ch >= '1' && ch <= '8') {
            for (let k = 0; k < Number(ch); k++) {
              out.push({ sq: `${FILES[file]}${8 - r}`, piece: null, light: (file + r) % 2 === 0 });
              file++;
            }
          } else {
            const white = ch === ch.toUpperCase();
            out.push({
              sq: `${FILES[file]}${8 - r}`,
              piece: `${white ? 'w' : 'b'}${ch.toUpperCase()}` as PieceCode,
              light: (file + r) % 2 === 0,
            });
            file++;
          }
        }
      }
      return orientation === 'w' ? out : out.reverse();
    }, [fen, orientation]);

    return (
      <div className="mini-board" aria-hidden="true">
        {cells.map((c) => (
          <div
            key={c.sq}
            className="mini-board-sq"
            style={{ backgroundColor: c.light ? palette.light : palette.dark }}
          >
            {tint && (c.sq === from || c.sq === to) && (
              <span className="mini-board-tint" style={{ backgroundColor: tint }} />
            )}
            {c.piece && <ChessPiece piece={c.piece} className="mini-board-piece" />}
          </div>
        ))}
      </div>
    );
  }
);

MiniBoard.displayName = 'MiniBoard';
