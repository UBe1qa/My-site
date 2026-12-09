import React, { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import type { EngineLine, EngineScore, Locale } from '../types/chess';
import { CLASSIFICATION_META, classifyCandidate, formatScore } from '../lib/eval';
import { classificationLabel, t } from '../i18n';
import { SanText } from './MiniPieceIcon';
import { MoveBadge } from './MoveBadge';

/** What the board should show while the pointer rests on a candidate line. */
export type LinePreview =
  | { kind: 'arrow'; from: string; to: string; color: string }
  | { kind: 'position'; fen: string; from: string; to: string };

interface CandidateLinesProps {
  locale: Locale;
  /** Position the candidates are for. */
  fen: string;
  lines: EngineLine[];
  depth: number;
  maxLines: number;
  /** The move actually played from this position in the game, if any. */
  playedUci?: string | null;
  /** Phone: one tight line per candidate, the continuation as plain text beside the move. */
  compact?: boolean;
  onPlayLine: (uciMoves: string[]) => void;
  onPreview?: (preview: LinePreview | null) => void;
}

const MAX_PV = 9;

/** Who the score favours: decides whether the score chip is ivory, ink or neutral. */
function scoreSide(score: EngineScore): 'white' | 'black' | 'even' {
  if (score.mate !== null && score.mate !== undefined) return score.mate > 0 ? 'white' : 'black';
  const cp = score.cp ?? 0;
  return cp > 15 ? 'white' : cp < -15 ? 'black' : 'even';
}

/** A mate says which side mates in words; a plain score keeps its sign. */
function chipText(locale: Locale, score: EngineScore): string {
  if (score.mate !== null && score.mate !== undefined && score.mate !== 0) {
    return t(locale, score.mate > 0 ? 'clMateWhite' : 'clMateBlack', { n: Math.abs(score.mate) });
  }
  return formatScore(score);
}

/**
 * Engine candidates for the side to move. The best move is the headline: large, tinted, with its
 * continuation underneath. The alternatives are one line each. Every row leads with the badge the
 * move would earn if played and ends with a score chip coloured for the side it favours, so the
 * list reads as "play this, those are worse" before any notation is read.
 */
export const CandidateLines: React.FC<CandidateLinesProps> = ({
  locale,
  fen,
  lines,
  depth,
  maxLines,
  playedUci,
  compact = false,
  onPlayLine,
  onPreview,
}) => {
  const parts = fen.split(' ');
  const mover: 'w' | 'b' = parts[1] === 'b' ? 'b' : 'w';
  const moveNumber = Number(parts[5]) || 1;

  // While the pointer is on the list the rows hold still: the engine keeps thinking, but a row
  // never changes under the cursor and a previewed position always matches the text.
  const [held, setHeld] = useState<EngineLine[] | null>(null);
  useEffect(() => setHeld(null), [fen]);
  const liveLines = held ?? lines;

  const rows = useMemo(() => {
    const shown = liveLines
      .filter((ln) => ln.pv.length > 0 && ln.pvSan.length > 0)
      .slice()
      .sort((a, b) => a.multipv - b.multipv)
      .slice(0, maxLines);
    const best = shown[0]?.score;
    return shown.map((ln, idx) => ({
      line: ln,
      cls: classifyCandidate(best ?? ln.score, ln.score, mover, idx === 0),
      best: idx === 0,
      len: Math.min(ln.pv.length, ln.pvSan.length, MAX_PV),
    }));
  }, [liveLines, maxLines, mover]);

  // Rows the list will grow to. The stored review result has fewer lines than the live search,
  // so the missing rows are held open and the move list below does not jump when they arrive.
  const expected = useMemo(() => {
    try {
      return Math.min(maxLines, new Chess(fen).moves().length);
    } catch {
      return 0;
    }
  }, [fen, maxLines]);

  if (rows.length === 0) return null;
  const waiting = Math.max(0, expected - rows.length);

  const positionAfter = (ln: EngineLine, upTo: number): LinePreview | null => {
    try {
      const chess = new Chess(fen);
      let last: { from: string; to: string } | null = null;
      for (let i = 0; i <= upTo; i++) {
        const uci = ln.pv[i];
        const mv = chess.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: uci.length > 4 ? uci[4] : undefined,
        });
        last = { from: mv.from, to: mv.to };
      }
      return last ? { kind: 'position', fen: chess.fen(), from: last.from, to: last.to } : null;
    } catch {
      return null;
    }
  };

  const arrowFor = (ln: EngineLine, cls: keyof typeof CLASSIFICATION_META): LinePreview => ({
    kind: 'arrow',
    from: ln.pv[0].slice(0, 2),
    to: ln.pv[0].slice(2, 4),
    color: CLASSIFICATION_META[cls].color,
  });

  return (
    <div className={`cl ${compact ? 'is-compact' : ''}`}>
      {!compact && (
        <div className="cl-head">
          <span className={`side-dot ${mover === 'w' ? 'is-white' : 'is-black'}`} />
          <span className="cl-title">
            {t(locale, mover === 'w' ? 'clTitleWhite' : 'clTitleBlack')}
          </span>
          {depth > 0 && depth < 100 && (
            <span className="cl-depth tabular">{t(locale, 'clDepth', { depth })}</span>
          )}
        </div>
      )}
      <div
        className="cl-rows"
        onMouseEnter={() => setHeld(lines)}
        onMouseLeave={() => {
          setHeld(null);
          onPreview?.(null);
        }}
      >
        {rows.map(({ line: ln, cls, best, len }) => {
          const played = Boolean(playedUci) && playedUci!.toLowerCase() === ln.pv[0].toLowerCase();
          return (
            <div
              key={ln.multipv}
              className={`cl-row ${best ? 'is-best' : ''}`}
              style={{ '--cl-tone': CLASSIFICATION_META[cls].color } as React.CSSProperties}
              onMouseEnter={() => onPreview?.(arrowFor(ln, cls))}
              onClick={() => onPlayLine([ln.pv[0]])}
            >
              <button
                type="button"
                className="cl-main"
                aria-label={`${ln.pvSan[0]} ${classificationLabel(locale, cls)} ${formatScore(ln.score)}`}
              >
                <MoveBadge cls={cls} size={compact ? 18 : best ? 26 : 20} />
                <span className="cl-move">
                  <SanText san={ln.pvSan[0]} color={mover} />
                </span>
                {played && (
                  <span className="cl-played">{t(locale, compact ? 'clPlayedShort' : 'clPlayed')}</span>
                )}
              </button>
              {compact && len > 1 && (
                <div className="cl-pv is-static" aria-hidden="true">
                  {ln.pvSan.slice(1, len).map((san, j) => {
                    const i = j + 1;
                    const white = (mover === 'w') === (i % 2 === 0);
                    const num = moveNumber + Math.floor((i + (mover === 'b' ? 1 : 0)) / 2);
                    const prefix = white ? `${num}.` : i === 1 ? `${num}...` : '';
                    return (
                      <span key={i} className="cl-pv-move">
                        {prefix && <span className="cl-pv-num tabular">{prefix}</span>}
                        <SanText san={san} color={white ? 'w' : 'b'} />
                      </span>
                    );
                  })}
                </div>
              )}
              {!compact && len > 1 && (
                <div className="cl-pv">
                  {ln.pvSan.slice(1, len).map((san, j) => {
                    const i = j + 1;
                    const white = (mover === 'w') === (i % 2 === 0);
                    const num = moveNumber + Math.floor((i + (mover === 'b' ? 1 : 0)) / 2);
                    const prefix = white ? `${num}.` : i === 1 ? `${num}...` : '';
                    return (
                      <button
                        key={i}
                        type="button"
                        className="cl-pv-move"
                        onMouseEnter={() => onPreview?.(positionAfter(ln, i))}
                        onMouseLeave={() => onPreview?.(arrowFor(ln, cls))}
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlayLine(ln.pv.slice(0, i + 1));
                        }}
                      >
                        {prefix && <span className="cl-pv-num tabular">{prefix}</span>}
                        <SanText san={san} color={white ? 'w' : 'b'} />
                      </button>
                    );
                  })}
                </div>
              )}
              <span className={`cl-chip tabular is-${scoreSide(ln.score)}`}>
                {chipText(locale, ln.score)}
              </span>
            </div>
          );
        })}
        {Array.from({ length: waiting }, (_, i) => (
          <div key={`wait-${i}`} className="cl-row is-wait" aria-hidden="true">
            <span className="cl-wait-bar" />
          </div>
        ))}
      </div>
    </div>
  );
};
