import React from 'react';
import type { PieceType } from '../types/chess';
import { MiniPieceIcon } from './MiniPieceIcon';

interface CapturedStripProps {
  pieces: PieceType[];
  advantage: number;
  /** Side the captured pieces belonged to (the opponent of the player they are listed beside). */
  color?: 'w' | 'b' | null;
}

export const CapturedStrip: React.FC<CapturedStripProps> = ({ pieces, advantage, color }) => {
  if (pieces.length === 0 && advantage <= 0) return null;
  return (
    <span className="captured-strip" aria-hidden="true">
      <span className="captured-icons">
        {pieces.map((p, idx) => (
          <MiniPieceIcon key={`${p}-${idx}`} type={p} size={13} className="captured-svg" color={color} />
        ))}
      </span>
      {advantage > 0 && <span className="captured-diff tabular">+{advantage}</span>}
    </span>
  );
};
