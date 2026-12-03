import React from 'react';
import type { MoveClassification } from '../types/chess';
import { CLASSIFICATION_META } from '../lib/eval';

/**
 * "Medal" move-classification badges (chosen 2026-12-02): champagne-gold rim, coloured enamel
 * centre, white glyph. Gradients live once in <MoveBadgeDefs/> (mounted at the app root) so each
 * badge is only a few nodes.
 */

const ALL: MoveClassification[] = [
  'book',
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

function mix(hex: string, t: number, to: '#ffffff' | '#000000'): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex);
  const b = p(to);
  return (
    '#' +
    a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')
  );
}

const Bang: React.FC<{ x: number; s?: number }> = ({ x, s = 1 }) => (
  <g transform={`translate(${x} 0)`}>
    <rect x={-1.9 * s} y={7.2 + (1 - s) * 6} width={3.8 * s} height={12.2 * s} rx={1.9 * s} />
    <circle cx={0} cy={23.6 - (1 - s) * 1.5} r={2.2 * s} />
  </g>
);

const Question: React.FC<{ x: number; s?: number }> = ({ x, s = 1 }) => (
  <g transform={`translate(${x} ${(1 - s) * 16}) scale(${s}) translate(-16 0)`}>
    <path
      d="M11.3 12.4a4.7 4.7 0 1 1 7 4.1c-1.5.9-2.3 1.7-2.3 3.4v.4"
      fill="none"
      stroke="#fff"
      strokeWidth={3.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx={16} cy={24.6} r={2.25} />
  </g>
);

function Glyph({ cls }: { cls: MoveClassification }) {
  switch (cls) {
    case 'brilliant':
      return (
        <>
          <Bang x={11.8} />
          <Bang x={20.2} />
        </>
      );
    case 'great':
      return <Bang x={16} />;
    case 'book':
      return (
        <path d="M7.5 10.6c3.3-1.3 6.2-1 8 .7v12.5c-1.8-1.5-4.7-1.8-8-.6z M24.5 10.6c-3.3-1.3-6.2-1-8 .7v12.5c1.8-1.5 4.7-1.8 8-.6z" />
      );
    case 'best':
      return (
        <path
          d="M16 7.6l2.55 5.2 5.75.84-4.16 4.05.98 5.72L16 20.7l-5.12 2.7.98-5.72-4.16-4.05 5.75-.84z"
          stroke="#fff"
          strokeWidth={1.6}
          strokeLinejoin="round"
        />
      );
    case 'excellent':
      return (
        <path
          d="M16 8.6l7.4 8.2h-4.5v6.6h-5.8v-6.6H8.6z"
          stroke="#fff"
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
      );
    case 'good':
      return (
        <path
          d="M9.6 16.6l4.4 4.4 8.4-9.2"
          fill="none"
          stroke="#fff"
          strokeWidth={3.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    case 'inaccuracy':
      return (
        <>
          <Question x={12.6} s={0.86} />
          <Bang x={21.4} s={0.86} />
        </>
      );
    case 'mistake':
      return <Question x={16} />;
    case 'miss':
      return (
        <path d="M11 11l10 10M21 11L11 21" stroke="#fff" strokeWidth={3.8} strokeLinecap="round" />
      );
    case 'blunder':
      return (
        <>
          <Question x={11.4} s={0.86} />
          <Question x={20.6} s={0.86} />
        </>
      );
    default:
      return null;
  }
}

/** Shared gradients and shadow for every badge. Mount once. */
export const MoveBadgeDefs: React.FC = () => (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="ml-medal-rim" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#FFF4D2" />
        <stop offset="0.45" stopColor="#D9B45E" />
        <stop offset="0.7" stopColor="#F7E2A4" />
        <stop offset="1" stopColor="#A9802E" />
      </linearGradient>
      {ALL.map((cls) => {
        const c = CLASSIFICATION_META[cls].color;
        return (
          <linearGradient key={cls} id={`ml-medal-${cls}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={mix(c, 0.12, '#ffffff')} />
            <stop offset="1" stopColor={mix(c, 0.22, '#000000')} />
          </linearGradient>
        );
      })}
      <filter id="ml-medal-shadow" x="-30%" y="-30%" width="160%" height="170%">
        <feDropShadow dx="0" dy="1.2" stdDeviation="1" floodColor="#000" floodOpacity="0.45" />
      </filter>
    </defs>
  </svg>
);

export const MoveBadge: React.FC<{
  cls: MoveClassification;
  size?: number | string;
  className?: string;
  title?: string;
}> = React.memo(({ cls, size = 18, className, title }) => {
  const c = CLASSIFICATION_META[cls].color;
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={`move-badge ${className ?? ''}`}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      style={{ overflow: 'visible', flex: 'none' }}
    >
      <g filter="url(#ml-medal-shadow)">
        <circle cx={16} cy={16} r={15.2} fill="url(#ml-medal-rim)" />
        <circle cx={16} cy={16} r={12.4} fill={mix(c, 0.5, '#000000')} />
        <circle cx={16} cy={16} r={11.9} fill={`url(#ml-medal-${cls})`} />
      </g>
      <g fill="#fff" transform="translate(16 16) scale(.82) translate(-16 -16)">
        <Glyph cls={cls} />
      </g>
    </svg>
  );
});

MoveBadge.displayName = 'MoveBadge';
