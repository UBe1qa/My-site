import React from 'react';
import type { PieceType } from '../types/chess';

interface MiniPieceIconProps {
  type: PieceType;
  size?: number;
  className?: string;
  /** Side the piece belongs to: ivory for White, dark with a light rim for Black. Without it the icon takes the text colour. */
  color?: 'w' | 'b' | null;
}

/**
 * Crisp inline SVG chess figurine (consistent across macOS, Windows, Android — never turns into emoji).
 */
export const MiniPieceIcon: React.FC<MiniPieceIconProps> = React.memo(
  ({ type, size = 14, className: base, color }) => {
    const className = color ? `${base ?? ''} piece-${color}`.trim() : base;
    switch (type) {
      case 'k':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M11 2h2v3h2v2h-2v2.2c1.2-.5 2.6-.7 3.8-.2 2 .8 2.9 3.1 2 5.2-.5 1.1-1.3 2-2.2 2.6L16 19H8l-.6-2.2c-.9-.6-1.7-1.5-2.2-2.6-.9-2.1 0-4.4 2-5.2 1.2-.5 2.6-.3 3.8.2V7H9V5h2V2zm-4 18h10v2H7v-2z" />
          </svg>
        );
      case 'q':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M5 16L3 7l5 4 4-6 4 6 5-4-2 9H5zm1 2h12v2.5H6V18z" />
            <circle cx="3" cy="6" r="1.4" />
            <circle cx="12" cy="4" r="1.4" />
            <circle cx="21" cy="6" r="1.4" />
          </svg>
        );
      case 'r':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M5 4h3v2.5h2.5V4h3v2.5H16V4h3v5l-2 2v6l1.5 2H5.5L7 17v-6L5 9V4zm0 16h14v2H5v-2z" />
          </svg>
        );
      case 'b':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <circle cx="12" cy="4.2" r="1.8" />
            <path d="M12 6.8c-3.1 1.6-4.8 4.4-4.2 7.2.3 1.3 1.1 2.3 2.1 3L8.5 19h7l-1.4-2c1-.7 1.8-1.7 2.1-3 .6-2.8-1.1-5.6-4.2-7.2zm-1 3.7h2v1.5h1.5v1.6H13V15h-2v-1.4H9.5V12H11v-1.5zM6 20h12v2H6v-2z" />
          </svg>
        );
      case 'n':
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M16.5 20H6.5v-2h10v2zm-1-3H8c0-3.2 2.2-4.6 3.2-6.3-1 .3-2.5 1-3.5 1.3-.9.3-1.8-.3-1.9-1.2-.1-.9.4-1.8 1.2-2.6l2.8-2.9L9.4 4l2.1.7C14.7 4.7 17.8 7.5 17.8 12c0 2-.8 3.7-2.3 5z" />
          </svg>
        );
      case 'p':
      default:
        return (
          <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
            <path d="M12 4.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm-2.5 7.2c-.9.8-1.5 1.9-1.5 3.1 0 .9.3 1.7.9 2.3L7 20h10l-1.9-2.9c.6-.6.9-1.4.9-2.3 0-1.2-.6-2.3-1.5-3.1h-5z" />
          </svg>
        );
    }
  }
);

MiniPieceIcon.displayName = 'MiniPieceIcon';

interface SanTextProps {
  san: string | null;
  /** Side that plays the move, so the figurine shows whose piece it is. */
  color?: 'w' | 'b' | null;
}

const SAN_TO_TYPE: Record<string, PieceType> = {
  K: 'k',
  Q: 'q',
  R: 'r',
  B: 'b',
  N: 'n',
};

export const SanText: React.FC<SanTextProps> = ({ san, color }) => {
  if (!san) return null;
  const pieceType = SAN_TO_TYPE[san[0]];
  if (!pieceType) return <>{san}</>;
  return (
    <span className="san-with-icon">
      <MiniPieceIcon type={pieceType} size={13} className="san-piece-icon" color={color} />
      <span>{san.slice(1)}</span>
    </span>
  );
};
