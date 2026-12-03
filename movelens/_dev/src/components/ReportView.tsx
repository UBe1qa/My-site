import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Crown, Play } from 'lucide-react';
import type {
  BoardThemeId,
  GameSummary,
  Locale,
  MoveAnalysis,
  MoveClassification,
  MoveNode,
  MoveTree,
  ParsedGame,
  PositionEval,
} from '../types/chess';
import {
  CLASSIFICATION_META,
  formatScore,
  phaseOfMoveNumber,
  scoreToWhiteWinPct,
  type GamePhase,
} from '../lib/eval';
import { classificationLabel, t } from '../i18n';
import { SanText } from './MiniPieceIcon';
import { ChessPiece } from './ChessPieces';
import { MiniBoard } from './MiniBoard';
import { MoveBadge } from './MoveBadge';

const STAT_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'book',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

const MOMENT_CLASSES = new Set<MoveClassification>(['brilliant', 'blunder', 'mistake', 'miss']);
const MAX_MOMENTS = 6;

const PHASES: Array<{ key: GamePhase; label: 'phaseOpening' | 'phaseMiddlegame' | 'phaseEndgame' }> = [
  { key: 'opening', label: 'phaseOpening' },
  { key: 'middlegame', label: 'phaseMiddlegame' },
  { key: 'endgame', label: 'phaseEndgame' },
];

/** One-line verdict on the whole game. Empty until every move has been analysed. */
export function summaryIntroText(locale: Locale, summary: GameSummary | null): string {
  if (!summary || summary.totalPlies <= 0 || summary.analyzedPlies < summary.totalPlies) return '';
  const avgAcc = (summary.white.accuracy + summary.black.accuracy) / 2;
  if (avgAcc >= 84) return t(locale, 'summaryIntroHigh');
  if (avgAcc >= 68) return t(locale, 'summaryIntroMid');
  return t(locale, 'summaryIntroLow');
}

const TURNING_CLASSES = new Set<MoveClassification>(['blunder', 'mistake', 'miss']);

/** The single mainline move that cost the most, if any move cost enough to decide the game. */
export function findTurningPoint(
  tree: MoveTree,
  nodeAnalyses: Record<string, MoveAnalysis>
): MoveNode | null {
  let worst: MoveNode | null = null;
  let worstLoss = 0;
  for (const id of tree.mainlineIds) {
    const node = tree.nodes[id];
    const an = nodeAnalyses[id];
    if (!node || node.ply <= 0 || !an || !TURNING_CLASSES.has(an.classification)) continue;
    if (an.winLoss > worstLoss) {
      worst = node;
      worstLoss = an.winLoss;
    }
  }
  return worst && worstLoss >= 15 ? worst : null;
}

/**
 * When no single move decided the game but one side still ended up clearly ahead: the move that
 * cost the loser the most. Lets the verdict say "it tilted bit by bit" instead of calling a
 * lost game stable.
 */
export function findCostliestSlip(
  tree: MoveTree,
  nodeAnalyses: Record<string, MoveAnalysis>
): MoveNode | null {
  let last: MoveNode | null = null;
  const worst: Record<'w' | 'b', { node: MoveNode | null; loss: number }> = {
    w: { node: null, loss: 0 },
    b: { node: null, loss: 0 },
  };
  for (const id of tree.mainlineIds) {
    const node = tree.nodes[id];
    const an = nodeAnalyses[id];
    if (!node || node.ply <= 0 || !node.color || !an) continue;
    last = node;
    if (an.classification !== 'book' && an.winLoss > worst[node.color].loss) {
      worst[node.color] = { node, loss: an.winLoss };
    }
  }
  const lastAn = last ? nodeAnalyses[last.id] : null;
  if (!last || !lastAn) return null;
  const whiteWin = last.color === 'w' ? lastAn.winPctAfter : 100 - lastAn.winPctAfter;
  const behind: 'w' | 'b' | null = whiteWin >= 80 ? 'b' : whiteWin <= 20 ? 'w' : null;
  if (!behind) return null;
  return worst[behind].loss >= 6.5 ? worst[behind].node : null;
}

const moveLabel = (n: MoveNode) => (n.color === 'w' ? `${n.moveNumber}. ` : `${n.moveNumber}... `);

/** The verdict as plain text, so every place that sums the game up says the same thing. */
export function gameVerdictText(
  locale: Locale,
  tree: MoveTree | null,
  summary: GameSummary | null,
  nodeAnalyses: Record<string, MoveAnalysis>
): string {
  const intro = summaryIntroText(locale, summary);
  if (!intro || !tree) return intro;
  const turning = findTurningPoint(tree, nodeAnalyses);
  if (turning) return `${moveLabel(turning)}${turning.san}${t(locale, 'rpTurningPoint')}`;
  const slip = findCostliestSlip(tree, nodeAnalyses);
  if (slip) {
    return `${t(locale, 'rpTiltedLead')}${moveLabel(slip)}${slip.san}${t(locale, 'rpTiltedTail')}`;
  }
  return intro;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** A number that glides to its new value, so the report visibly fills in while analysing. */
const CountUp: React.FC<{ value: number; decimals?: number; group?: boolean }> = ({
  value,
  decimals = 0,
  group = false,
}) => {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0));
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(value);
      return;
    }
    const from = shownRef.current;
    if (from === value) return;
    const started = performance.now();
    const duration = 520;
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - started) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(from + (value - from) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  const text = group
    ? Math.round(shown).toLocaleString('en-US')
    : shown.toFixed(decimals);
  return <>{text}</>;
};

interface ReportViewProps {
  locale: Locale;
  game: ParsedGame;
  tree: MoveTree;
  summary: GameSummary | null;
  nodeEvals: Record<string, PositionEval>;
  nodeAnalyses: Record<string, MoveAnalysis>;
  analyzing: boolean;
  progress: { current: number; total: number };
  analysisDepth: number;
  boardTheme: BoardThemeId;
  /** Which side sits at the bottom of the small boards; follows the main board. */
  orientation?: 'w' | 'b';
  /** True when the review has not left the starting position yet. */
  atStart?: boolean;
  onStartAnalyze: () => void;
  /** Called when a moment, a count or a point on the graph is picked. */
  onPickNode: (nodeId: string) => void;
  /** Leaves the report for the move-by-move review. Omit to hide the button. */
  onStartReview?: () => void;
}

/** Game report: the two accuracies face to face, the story of the game, counts and key moments. */
export const ReportView: React.FC<ReportViewProps> = ({
  locale,
  game,
  tree,
  summary,
  nodeEvals,
  nodeAnalyses,
  analyzing,
  progress,
  analysisDepth,
  boardTheme,
  orientation = 'w',
  atStart = true,
  onStartAnalyze,
  onPickNode,
  onStartReview,
}) => {
  const mainline = useMemo(
    () =>
      tree.mainlineIds
        .map((id) => tree.nodes[id])
        .filter((n): n is MoveNode => Boolean(n) && n.ply > 0),
    [tree]
  );
  const totalPlies = Math.max(1, mainline.length);

  // The story strip: White's winning chances after every move, plus where the phases change.
  const story = useMemo(() => {
    const W = 400;
    const H = 72;
    const pts: Array<{ x: number; y: number }> = [];
    const rootEval = nodeEvals[tree.rootId];
    if (rootEval) pts.push({ x: 0, y: H - (scoreToWhiteWinPct(rootEval.score) / 100) * H });
    const dots: Array<{ id: string; left: number; top: number; cls: MoveClassification }> = [];
    for (const n of mainline) {
      const ev = nodeEvals[n.id];
      if (!ev) continue;
      const pct = n.isCheckmate ? (n.color === 'w' ? 100 : 0) : scoreToWhiteWinPct(ev.score);
      const x = (n.ply / totalPlies) * W;
      const y = H - (pct / 100) * H;
      pts.push({ x, y });
      const cls = nodeAnalyses[n.id]?.classification;
      if (cls && MOMENT_CLASSES.has(cls)) {
        dots.push({
          id: n.id,
          left: (n.ply / totalPlies) * 100,
          top: Math.max(8, Math.min(92, (y / H) * 100)),
          cls,
        });
      }
    }
    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const area = pts.length
      ? `${line} L${pts[pts.length - 1].x.toFixed(1)} ${H} L${pts[0].x.toFixed(1)} ${H} Z`
      : '';
    const spans: Record<GamePhase, number> = { opening: 0, middlegame: 0, endgame: 0 };
    for (const n of mainline) spans[phaseOfMoveNumber(n.moveNumber)]++;
    return { W, H, line, area, dots, spans };
  }, [mainline, nodeAnalyses, nodeEvals, totalPlies, tree.rootId]);

  // Key moments, in game order: blunders, mistakes, misses and brilliancies.
  const moments = useMemo(() => {
    const list: Array<{ node: MoveNode; analysis: MoveAnalysis }> = [];
    for (const n of mainline) {
      const an = nodeAnalyses[n.id];
      if (an && MOMENT_CLASSES.has(an.classification)) list.push({ node: n, analysis: an });
    }
    if (list.length <= MAX_MOMENTS) return list;
    // Too many to show: keep the costliest ones, still in game order.
    const keep = new Set(
      list
        .slice()
        .sort((a, b) => b.analysis.winLoss - a.analysis.winLoss)
        .slice(0, MAX_MOMENTS)
        .map((m) => m.node.id)
    );
    return list.filter((m) => keep.has(m.node.id));
  }, [mainline, nodeAnalyses]);

  // The single move that cost the most, for the one-line verdict.
  const turningPoint = useMemo(() => findTurningPoint(tree, nodeAnalyses), [tree, nodeAnalyses]);
  // Or, when nothing that big happened, the loser's costliest move.
  const slip = useMemo(
    () => (turningPoint ? null : findCostliestSlip(tree, nodeAnalyses)),
    [turningPoint, tree, nodeAnalyses]
  );

  // Scrubbing the graph: which move the pointer is over.
  const [hoverPly, setHoverPly] = useState<number | null>(null);
  const plyAt = (e: React.MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return null;
    const raw = Math.round(((e.clientX - box.left) / box.width) * totalPlies);
    return Math.max(1, Math.min(mainline.length, raw));
  };
  const hoverNode = hoverPly !== null ? mainline[hoverPly - 1] ?? null : null;
  const hoverEval = hoverNode ? nodeEvals[hoverNode.id] : undefined;
  const hoverCls = hoverNode ? nodeAnalyses[hoverNode.id]?.classification : undefined;

  const pickCursor = useRef<Record<string, number>>({});
  const pickCount = (side: 'w' | 'b', cls: MoveClassification) => {
    const ids = mainline
      .filter((n) => n.color === side && nodeAnalyses[n.id]?.classification === cls)
      .map((n) => n.id);
    if (ids.length === 0) return;
    const key = `${side}-${cls}`;
    const idx = (pickCursor.current[key] ?? 0) % ids.length;
    pickCursor.current[key] = idx + 1;
    onPickNode(ids[idx]);
  };

  const hasAnalysis = summary !== null && summary.analyzedPlies > 0;
  const complete =
    summary !== null && summary.totalPlies > 0 && summary.analyzedPlies >= summary.totalPlies;

  if (!hasAnalysis || !summary) {
    return (
      <div className="report-scroll">
        <div className="empty-state">
          <p className="empty-desc">
            {analyzing
              ? t(locale, 'analyzingProgress', {
                  current: progress.current,
                  total: progress.total,
                  depth: analysisDepth,
                })
              : t(locale, 'startReview')}
          </p>
          {!analyzing && (
            <button type="button" className="btn btn-primary" onClick={onStartAnalyze}>
              <Play size={14} />
              <span>{t(locale, 'startReview')}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const winner = game.result === '1-0' ? 'w' : game.result === '0-1' ? 'b' : null;
  const resultText =
    game.result === '1-0' || game.result === '0-1'
      ? game.result
      : game.result === '1/2-1/2'
      ? '½-½'
      : null;

  const maxCount = Math.max(
    1,
    ...STAT_ORDER.map((c) => Math.max(summary.white.counts[c], summary.black.counts[c]))
  );


  const seeInReview = t(locale, 'rpSeeInReview');

  const verdictMove = turningPoint ?? slip;
  const verdict = !complete
    ? t(locale, 'rpFilling', { current: summary.analyzedPlies, total: summary.totalPlies })
    : verdictMove
    ? null
    : summaryIntroText(locale, summary);

  const side = (color: 'w' | 'b') => {
    const s = color === 'w' ? summary.white : summary.black;
    const name = color === 'w' ? game.white : game.black;
    const rating = color === 'w' ? game.whiteRating : game.blackRating;
    const won = complete && winner === color;
    return (
      <div className={`rp-side ${color === 'w' ? 'is-white' : 'is-black'} ${won ? 'is-winner' : ''}`}>
        <ChessPiece piece={color === 'w' ? 'wK' : 'bK'} className="rp-side-mark" />
        <div className="rp-side-name">
          {won && <Crown size={15} className="rp-crown" aria-label={t(locale, 'rpWinner')} />}
          <span className="truncate">{name}</span>
          {rating ? <span className="rp-side-rating tabular">{rating}</span> : null}
        </div>
        <div className="rp-acc tabular">
          <CountUp value={s.accuracy} decimals={1} />
        </div>
        <div className="rp-side-sub">{t(locale, 'accuracy')}</div>
        <div className="rp-level tabular">
          {s.estimatedRating !== null ? (
            <>
              {t(locale, 'rpLevel')} <b><CountUp value={s.estimatedRating} group /></b>
            </>
          ) : (
            '\u00a0'
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="report-scroll rp">
      <div className="rp-duel">
        {side('w')}
        {side('b')}
        {complete && resultText && <span className="rp-result tabular">{resultText}</span>}
      </div>

      <p className="rp-verdict">
        {verdict ?? (
          <>
            {!turningPoint && t(locale, 'rpTiltedLead')}
            <button
              type="button"
              className="rp-verdict-move"
              onClick={() => onPickNode(verdictMove!.id)}
              title={seeInReview}
            >
              <span className="tabular">{moveLabel(verdictMove!)}</span>
              <SanText san={verdictMove!.san} color={verdictMove!.color} />
            </button>
            {t(locale, turningPoint ? 'rpTurningPoint' : 'rpTiltedTail')}
          </>
        )}
      </p>

      <div className="rp-story">
        <div className="rp-story-head">
          <h3 className="rp-h">{t(locale, 'rpFlowTitle')}</h3>
          <span className="rp-story-hint">{t(locale, 'rpFlowHint')}</span>
        </div>
        <div
          className="rp-graph"
          onMouseMove={(e) => setHoverPly(plyAt(e))}
          onMouseLeave={() => setHoverPly(null)}
          onClick={(e) => {
            const ply = plyAt(e);
            const n = ply !== null ? mainline[ply - 1] : null;
            if (n) onPickNode(n.id);
          }}
        >
          <svg viewBox={`0 0 ${story.W} ${story.H}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="rp-area-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#fbf8f1" />
                <stop offset="1" stopColor="#d9d2c2" />
              </linearGradient>
            </defs>
            {story.area && <path className="rp-graph-area" d={story.area} fill="url(#rp-area-fill)" />}
            <line className="rp-graph-mid" x1="0" y1={story.H / 2} x2={story.W} y2={story.H / 2} />
          </svg>
          {(['opening', 'middlegame'] as const).map((k, i) => {
            const upTo = i === 0 ? story.spans.opening : story.spans.opening + story.spans.middlegame;
            if (upTo <= 0 || upTo >= totalPlies) return null;
            return <span key={k} className="rp-graph-cut" style={{ left: `${(upTo / totalPlies) * 100}%` }} />;
          })}
          {story.dots.map((d) => (
            <button
              key={d.id}
              type="button"
              className="rp-dot"
              style={{
                left: `${d.left}%`,
                top: `${d.top}%`,
                backgroundColor: CLASSIFICATION_META[d.cls].color,
              }}
              onClick={(e) => {
                e.stopPropagation();
                onPickNode(d.id);
              }}
              aria-label={`${tree.nodes[d.id]?.san ?? ''} ${classificationLabel(locale, d.cls)}`}
            />
          ))}
          {hoverNode && (
            <>
              <span
                className="rp-scrub"
                style={{ left: `${(hoverNode.ply / totalPlies) * 100}%` }}
              />
              <span
                className="rp-scrub-tip"
                style={{
                  left: `${Math.max(18, Math.min(80, (hoverNode.ply / totalPlies) * 100))}%`,
                }}
              >
                {hoverCls && <MoveBadge cls={hoverCls} size={16} />}
                <span className="tabular">{moveLabel(hoverNode)}</span>
                <SanText san={hoverNode.san} color={hoverNode.color} />
                {hoverEval && <b className="tabular">{formatScore(hoverEval.score)}</b>}
              </span>
            </>
          )}
        </div>
        <div className="rp-phases">
          {PHASES.map(({ key, label }) => {
            const span = story.spans[key];
            if (span <= 0) return null;
            const wv = summary.white.phases[key];
            const bv = summary.black.phases[key];
            return (
              <div key={key} className="rp-phase" style={{ flexGrow: span }}>
                <span className="rp-phase-name">{t(locale, label)}</span>
                <span className="rp-phase-nums tabular">
                  <span className="rp-phase-side">{t(locale, 'white')}</span>
                  {wv !== null ? wv.toFixed(0) : '–'}
                  <span className="rp-phase-side">{t(locale, 'black')}</span>
                  {bv !== null ? bv.toFixed(0) : '–'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="rp-bf" role="table" aria-label={t(locale, 'rpCountsLabel')}>
        {STAT_ORDER.map((cls, i) => {
          const w = summary.white.counts[cls];
          const b = summary.black.counts[cls];
          const color = CLASSIFICATION_META[cls].color;
          const label = classificationLabel(locale, cls);
          const cell = (sideColor: 'w' | 'b', count: number) => (
            <button
              type="button"
              className={`rp-bf-cell ${sideColor === 'w' ? 'is-left' : 'is-right'}`}
              disabled={count === 0}
              onClick={() => pickCount(sideColor, cls)}
              title={count > 0 ? seeInReview : undefined}
              aria-label={`${sideColor === 'w' ? game.white : game.black} ${label} ${count}`}
            >
              <span className="rp-bf-track">
                <span
                  className="rp-bf-bar"
                  style={{ width: `${(count / maxCount) * 100}%`, backgroundColor: color }}
                />
              </span>
              <span className={`rp-bf-num tabular ${count === 0 ? 'is-zero' : ''}`} style={count ? { color } : undefined}>
                {count}
              </span>
            </button>
          );
          return (
            <div
              key={cls}
              className={`rp-bf-row ${w + b === 0 ? 'is-empty' : ''}`}
              role="row"
              style={{ '--rp-i': i } as React.CSSProperties}
            >
              {cell('w', w)}
              <span className="rp-bf-spine">
                <MoveBadge cls={cls} size={22} />
                <span className="rp-bf-label">{label}</span>
              </span>
              {cell('b', b)}
            </div>
          );
        })}
      </div>

      <p className="rp-bf-note">{t(locale, 'rpCountsHint')}</p>

      <div className="rp-moments">
        <h3 className="rp-h">{t(locale, 'keyMomentsTitle')}</h3>
        {moments.length === 0 ? (
          <p className="rp-muted">{complete ? t(locale, 'noKeyMoments') : ''}</p>
        ) : (
          <div className="rp-moment-list">
            {moments.map(({ node, analysis }) => {
              const color = CLASSIFICATION_META[analysis.classification].color;
              return (
                <button
                  key={node.id}
                  type="button"
                  className="rp-moment"
                  style={{ '--rp-tone': color } as React.CSSProperties}
                  onClick={() => onPickNode(node.id)}
                  title={seeInReview}
                >
                  <span className="rp-moment-board">
                    <MiniBoard
                      fen={node.fen}
                      theme={boardTheme}
                      orientation={orientation}
                      from={node.from}
                      to={node.to}
                      tint={`${color}99`}
                    />
                    <MoveBadge cls={analysis.classification} size={22} className="rp-moment-badge" />
                  </span>
                  <span className="rp-moment-text">
                    <span className="rp-moment-kind">
                      <span className={`side-dot ${node.color === 'w' ? 'is-white' : 'is-black'}`} />
                      {classificationLabel(locale, analysis.classification)}
                    </span>
                    <span className="rp-moment-move">
                      <span className="tabular">{moveLabel(node)}</span>
                      <SanText san={node.san} color={node.color} />
                    </span>
                    {analysis.classification !== 'brilliant' && analysis.bestMoveSan && (
                      <span className="rp-moment-best">
                        {t(locale, 'rpBestWas')}
                        <SanText san={analysis.bestMoveSan} color={node.color} />
                      </span>
                    )}
                  </span>
                  <ArrowRight size={16} className="rp-moment-go" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {onStartReview && (
        <div className="rp-cta-wrap">
          <button type="button" className="rp-cta" onClick={onStartReview} disabled={!complete}>
            {complete ? (
              <>
                <Play size={15} />
                <span>{t(locale, atStart ? 'rpStartReview' : 'rpResumeReview')}</span>
              </>
            ) : (
              <span className="tabular">
                {t(locale, 'rpFilling', {
                  current: summary.analyzedPlies,
                  total: summary.totalPlies,
                })}
              </span>
            )}
          </button>
        </div>
      )}
    </div>
  );
};
