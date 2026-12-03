import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  CornerUpLeft,
  ExternalLink,
  Cpu,
  Sparkles,
  RefreshCw,
  ChevronFirst,
  ChevronLeft,
  ChevronRight,
  ChevronLast,
  AlertTriangle,
  ArrowUpDown,
  Volume2,
  VolumeX,
  X,
  GitBranch,
  BarChart2,
  Compass,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import type {
  GameSummary,
  Locale,
  MoveAnalysis,
  MoveClassification,
  MoveNode,
  MoveTree,
  ParsedGame,
  PositionEval,
} from '../types/chess';
import { CLASSIFICATION_META, formatScore } from '../lib/eval';
import { buildTacticalExplanation } from '../lib/explain';
import { getFirstVariationLine } from '../lib/tree';
import { classificationLabel, t } from '../i18n';
import { EvalChart } from './EvalChart';
import { SanText } from './MiniPieceIcon';
import { MoveBadge } from './MoveBadge';

export interface RetryState {
  parentId: string;
  origNodeId: string;
  bestUci: string;
  status: 'prompt' | 'correct' | 'wrong';
  triedSan?: string;
}

interface ReviewPanelProps {
  locale: Locale;
  game: ParsedGame | null;
  tree: MoveTree | null;
  currentNodeId: string;
  nodeEvals: Record<string, PositionEval>;
  nodeAnalyses: Record<string, MoveAnalysis>;
  summary: GameSummary | null;
  analyzing: boolean;
  evaluatingVariation: boolean;
  progress: { current: number; total: number };
  analysisDepth: number;
  multiPv: number;
  engineStatus: 'loading' | 'ready' | 'error';
  liveEval: PositionEval | null;
  retryState: RetryState | null;
  autoplay: boolean;
  soundEnabled: boolean;
  onStartAnalyze: () => void;
  onStopAnalyze: () => void;
  onOpenEngineSettings: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectMainlinePly: (ply: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onFirst: () => void;
  onLast: () => void;
  onToggleAutoplay: () => void;
  onJumpNextError: () => void;
  onFlipBoard: () => void;
  onToggleSound: () => void;
  onShowBestLine: () => void;
  onStartRetry: () => void;
  onCancelRetry: () => void;
  onPlayEngineMove: (uci: string) => void;
  onBackToMainline: () => void;
  onDeleteVariation: (nodeId: string) => void;
}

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

export const ReviewPanel: React.FC<ReviewPanelProps> = ({
  locale,
  game,
  tree,
  currentNodeId,
  nodeEvals,
  nodeAnalyses,
  summary,
  analyzing,
  evaluatingVariation,
  progress,
  analysisDepth,
  multiPv,
  engineStatus,
  liveEval,
  retryState,
  autoplay,
  soundEnabled,
  onStartAnalyze,
  onStopAnalyze,
  onOpenEngineSettings,
  onSelectNode,
  onSelectMainlinePly,
  onPrev,
  onNext,
  onFirst,
  onLast,
  onToggleAutoplay,
  onJumpNextError,
  onFlipBoard,
  onToggleSound,
  onShowBestLine,
  onStartRetry,
  onCancelRetry,
  onPlayEngineMove,
  onBackToMainline,
  onDeleteVariation,
}) => {
  const [panelTab, setPanelTab] = useState<'review' | 'report'>('review');
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);
  const moveListWrapRef = useRef<HTMLDivElement | null>(null);

  // Keep the active move visible by scrolling the move list only. scrollIntoView would also
  // scroll the page on phones, moving the next-move button out from under the thumb.
  useEffect(() => {
    const el = activeMoveRef.current;
    const wrap = moveListWrapRef.current;
    if (panelTab !== 'review' || !el || !wrap) return;
    const elRect = el.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const margin = 6;
    let delta = 0;
    if (elRect.top < wrapRect.top + margin) {
      delta = elRect.top - wrapRect.top - margin;
    } else if (elRect.bottom > wrapRect.bottom - margin) {
      delta = elRect.bottom - wrapRect.bottom + margin;
    }
    if (delta !== 0) {
      wrap.scrollTo({ top: wrap.scrollTop + delta, behavior: 'smooth' });
    }
  }, [currentNodeId, panelTab]);

  // Build mainline ply maps for EvalChart
  const { mainlinePosEvals, mainlineAnalyses, currentMainlinePly } = useMemo(() => {
    const posMap: Record<number, PositionEval> = {};
    const anMap: Record<number, MoveAnalysis> = {};
    if (!tree) return { mainlinePosEvals: posMap, mainlineAnalyses: anMap, currentMainlinePly: 0 };

    for (const id of tree.mainlineIds) {
      const n = tree.nodes[id];
      if (!n) continue;
      if (nodeEvals[id]) posMap[n.ply] = nodeEvals[id];
      if (nodeAnalyses[id]) anMap[n.ply] = nodeAnalyses[id];
    }

    // Find closest mainline ancestor ply
    let cur: MoveNode | undefined = tree.nodes[currentNodeId];
    while (cur && !cur.isMainline && cur.parentId) {
      cur = tree.nodes[cur.parentId];
    }
    return {
      mainlinePosEvals: posMap,
      mainlineAnalyses: anMap,
      currentMainlinePly: cur?.ply ?? 0,
    };
  }, [tree, nodeEvals, nodeAnalyses, currentNodeId]);

  const hasVariations = useMemo(() => {
    if (!tree) return false;
    return Object.values(tree.nodes).some((n) => !n.isMainline);
  }, [tree]);

  const hasErrors = useMemo(() => {
    if (!tree) return false;
    return tree.mainlineIds.some((id) => {
      const cls = nodeAnalyses[id]?.classification;
      return cls === 'blunder' || cls === 'mistake' || cls === 'inaccuracy' || cls === 'miss';
    });
  }, [tree, nodeAnalyses]);

  const keyMoments = useMemo(() => {
    if (!tree) return [];
    const list: Array<{ node: MoveNode; analysis: MoveAnalysis }> = [];
    for (const id of tree.mainlineIds) {
      const n = tree.nodes[id];
      const an = nodeAnalyses[id];
      if (
        n &&
        an &&
        (an.classification === 'blunder' || an.classification === 'mistake')
      ) {
        list.push({ node: n, analysis: an });
      }
    }
    return list;
  }, [tree, nodeAnalyses]);

  if (!game || !tree) {
    return (
      <div className="review-panel">
        <div className="empty-state">
          <p className="empty-title">{t(locale, 'noGamesYet')}</p>
          <p className="empty-desc">{t(locale, 'noGamesHint')}</p>
        </div>
      </div>
    );
  }

  const currentNode = tree.nodes[currentNodeId] ?? tree.nodes[tree.rootId];
  const parentNode = currentNode.parentId ? tree.nodes[currentNode.parentId] : null;
  const isVariation = !currentNode.isMainline;
  const currentAnalysis = currentNode.ply > 0 ? nodeAnalyses[currentNode.id] : undefined;
  const currentEval = nodeEvals[currentNode.id] ?? liveEval;
  const hasNext = currentNode.children.length > 0;
  const hasPrev = currentNode.parentId !== null;

  const hasAnalysis = summary !== null && summary.analyzedPlies > 0;
  const isComplete =
    summary !== null && summary.totalPlies > 0 && summary.analyzedPlies >= summary.totalPlies;

  const canShowBetterActions =
    Boolean(currentAnalysis) &&
    currentAnalysis!.bestMoveUci !== null &&
    currentAnalysis!.classification !== 'best' &&
    currentAnalysis!.classification !== 'book';

  const explanationText =
    currentAnalysis && parentNode
      ? buildTacticalExplanation({
          locale,
          node: currentNode,
          parentFen: parentNode.fen,
          analysis: currentAnalysis,
        })
      : null;

  // Build move rows from mainlineIds (skip root at index 0)
  const moveRows: Array<{
    moveNumber: number;
    white?: MoveNode;
    black?: MoveNode;
    whiteVarRoots: string[];
    blackVarRoots: string[];
  }> = [];

  for (let i = 1; i < tree.mainlineIds.length; i++) {
    const node = tree.nodes[tree.mainlineIds[i]];
    if (!node) continue;
    const parent = node.parentId ? tree.nodes[node.parentId] : null;
    const siblingVars = parent
      ? parent.children.filter((cid) => cid !== node.id && !tree.nodes[cid]?.isMainline)
      : [];

    if (node.color === 'w') {
      moveRows.push({
        moveNumber: node.moveNumber,
        white: node,
        whiteVarRoots: siblingVars,
        blackVarRoots: [],
      });
    } else {
      const last = moveRows[moveRows.length - 1];
      if (last && !last.black && last.moveNumber === node.moveNumber) {
        last.black = node;
        last.blackVarRoots = siblingVars;
      } else {
        moveRows.push({
          moveNumber: node.moveNumber,
          black: node,
          whiteVarRoots: [],
          blackVarRoots: siblingVars,
        });
      }
    }
  }

  // Also check variations hung off the very last mainline node
  const lastMainlineNode = tree.nodes[tree.mainlineIds[tree.mainlineIds.length - 1]];
  const trailingVarRoots = lastMainlineNode
    ? lastMainlineNode.children.filter((cid) => !tree.nodes[cid]?.isMainline)
    : [];

  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 0;

  const summaryIntro = (() => {
    // A verdict on the whole game only makes sense once every move is analysed.
    if (!summary || !isComplete) return '';
    const avgAcc = (summary.white.accuracy + summary.black.accuracy) / 2;
    if (avgAcc >= 84) return t(locale, 'summaryIntroHigh');
    if (avgAcc >= 68) return t(locale, 'summaryIntroMid');
    return t(locale, 'summaryIntroLow');
  })();

  const renderVariationBranches = (rootIds: string[]) => {
    if (rootIds.length === 0) return null;
    return (
      <div className="var-branch-group">
        {rootIds.map((vid) => {
          const line = getFirstVariationLine(tree, vid);
          if (line.length === 0) return null;
          return (
            <div key={vid} className="var-branch-row">
              <div className="var-branch-line">
                <GitBranch size={11} className="var-branch-icon" />
                {line.map((vn, idx) => {
                  const an = nodeAnalyses[vn.id];
                  const cls = an?.classification;
                  const isActive = currentNodeId === vn.id;
                  const prefix =
                    vn.color === 'w'
                      ? `${vn.moveNumber}.`
                      : idx === 0
                      ? `${vn.moveNumber}...`
                      : '';
                  return (
                    <button
                      key={vn.id}
                      ref={isActive ? activeMoveRef : undefined}
                      type="button"
                      className={`var-move-chip ${isActive ? 'is-active' : ''}`}
                      onClick={() => onSelectNode(vn.id)}
                    >
                      {prefix && <span className="var-move-num tabular">{prefix}</span>}
                      <SanText san={vn.san} />
                      {cls && cls !== 'good' && (
                        <MoveBadge cls={cls} size={15} className="var-move-glyph-badge" />
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="var-delete-btn"
                onClick={() => onDeleteVariation(vid)}
                title={t(locale, 'deleteVariation')}
                aria-label={t(locale, 'deleteVariation')}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="review-panel">
      {/* Top Bar: Tabs + Analyze Control */}
      <div className="review-top">
        <div className="panel-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'review'}
            className={`panel-tab ${panelTab === 'review' ? 'is-active' : ''}`}
            onClick={() => setPanelTab('review')}
          >
            <Compass size={14} />
            <span>{t(locale, 'tabReview')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panelTab === 'report'}
            className={`panel-tab ${panelTab === 'report' ? 'is-active' : ''}`}
            onClick={() => setPanelTab('report')}
          >
            <BarChart2 size={14} />
            <span>{t(locale, 'tabSummary')}</span>
          </button>
        </div>

        <div className="review-header-actions">
          {game.url && (
            <a
              href={game.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ghost-sm"
              title={t(locale, 'openOnChessCom')}
            >
              <ExternalLink size={13} />
            </a>
          )}
          {analyzing ? (
            <button type="button" className="btn btn-danger-sm" onClick={onStopAnalyze}>
              <Square size={11} />
              <span>{t(locale, 'stopReview')}</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary-sm"
              onClick={onStartAnalyze}
              disabled={engineStatus === 'error'}
            >
              {hasAnalysis ? <RotateCcw size={12} /> : <Play size={12} />}
              <span>{hasAnalysis ? t(locale, 'reAnalyze') : t(locale, 'startReview')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Slim Engine Progress & Identity Strip (Click to open engine settings!) */}
      <div className="engine-status-strip">
        <button
          type="button"
          className="engine-pill-btn"
          onClick={onOpenEngineSettings}
          title={t(locale, 'settingsTabEngine')}
        >
          <Cpu size={12} />
          <span className="tabular">
            {engineStatus === 'error'
              ? t(locale, 'errEngine')
              : engineStatus === 'loading'
              ? t(locale, 'engineLoading')
              : analyzing
              ? t(locale, 'analyzingProgress', {
                  current: progress.current,
                  total: progress.total,
                  depth: analysisDepth,
                })
              : evaluatingVariation
              ? `Stockfish 19 · ${t(locale, 'variationEvaluating')}`
              : liveEval && liveEval.depth > 0
              ? `Stockfish 19 · depth=${liveEval.depth}`
              : isComplete
              ? t(locale, 'analysisComplete', { depth: analysisDepth })
              : t(locale, 'engineReady')}
          </span>
        </button>
        {hasAnalysis && summary && (
          <div className="mini-acc-pills tabular">
            <span className="mini-acc is-white">{summary.white.accuracy.toFixed(0)}%</span>
            <span className="mini-acc-sep">/</span>
            <span className="mini-acc is-black">{summary.black.accuracy.toFixed(0)}%</span>
          </div>
        )}
      </div>

      {analyzing && (
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
      )}

      {panelTab === 'review' ? (
        <>
          {/* Coach Callout Card */}
          <div className={`coach-card ${isVariation ? 'is-variation' : ''} ${retryState ? 'is-retry' : ''}`}>
            {retryState ? (
              <div className="retry-card-body">
                <div className="coach-card-head">
                  <span
                    className={`retry-status-pill is-${retryState.status}`}
                  >
                    {retryState.status === 'correct' ? (
                      <CheckCircle2 size={14} />
                    ) : retryState.status === 'wrong' ? (
                      <XCircle size={14} />
                    ) : (
                      <RefreshCw size={13} />
                    )}
                    <span>{t(locale, 'retryMove')}</span>
                  </span>
                  <button type="button" className="btn-ghost-sm" onClick={onCancelRetry}>
                    {t(locale, 'retryCancel')}
                  </button>
                </div>
                <p className="coach-comment">
                  {retryState.status === 'prompt'
                    ? t(locale, 'retryPrompt')
                    : retryState.status === 'correct'
                    ? t(locale, 'retryCorrect', { move: retryState.triedSan ?? '' })
                    : t(locale, 'retryWrong', { move: retryState.triedSan ?? '' })}
                </p>
              </div>
            ) : (
              <>
                <div className="coach-card-head">
                  <div className="coach-title-cluster">
                    {currentAnalysis ? (
                      <span
                        className="cls-pill"
                        style={{
                          color: CLASSIFICATION_META[currentAnalysis.classification].color,
                          backgroundColor: CLASSIFICATION_META[currentAnalysis.classification].bg,
                        }}
                      >
                        <MoveBadge cls={currentAnalysis.classification} size={20} />
                        {classificationLabel(locale, currentAnalysis.classification)}
                      </span>
                    ) : isVariation ? (
                      <span className="variation-pill">
                        <GitBranch size={11} />
                        {t(locale, 'variationMode')}
                      </span>
                    ) : null}

                    <span className="coach-move-label">
                      {currentNode.ply === 0 ? (
                        t(locale, 'startPosition')
                      ) : (
                        <>
                          <span className="tabular">
                            {currentNode.color === 'w'
                              ? `${currentNode.moveNumber}. `
                              : `${currentNode.moveNumber}... `}
                          </span>
                          <SanText san={currentNode.san} />
                        </>
                      )}
                    </span>
                  </div>

                  <div className="coach-head-right">
                    {isVariation && (
                      <button
                        type="button"
                        className="btn-ghost-sm"
                        onClick={onBackToMainline}
                      >
                        <CornerUpLeft size={12} />
                        <span>{t(locale, 'backToMainline')}</span>
                      </button>
                    )}
                    {currentEval && (
                      <span className="score-chip tabular">
                        {formatScore(currentEval.score)}
                      </span>
                    )}
                  </div>
                </div>

                <p className="coach-comment">
                  {currentNode.ply === 0
                    ? summaryIntro || game.opening || t(locale, 'sandboxTip')
                    : explanationText ??
                      (evaluatingVariation
                        ? t(locale, 'variationEvaluating')
                        : t(locale, 'variationHint'))}
                </p>

                {/* Primary Coach Actions Row */}
                <div className="coach-actions-row">
                  <button
                    type="button"
                    className="coach-prev-btn"
                    onClick={onPrev}
                    disabled={!hasPrev}
                    aria-label="Previous move"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {canShowBetterActions && (
                    <>
                      <button
                        type="button"
                        className="coach-action-btn"
                        onClick={onShowBestLine}
                      >
                        <Sparkles size={13} />
                        <span>{t(locale, 'showBestLine')}</span>
                      </button>
                      {!isVariation && (
                        <button
                          type="button"
                          className="coach-action-btn"
                          onClick={onStartRetry}
                        >
                          <RefreshCw size={13} />
                          <span>{t(locale, 'retryMove')}</span>
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    className="coach-next-btn"
                    onClick={onNext}
                    disabled={!hasNext}
                  >
                    <span>{t(locale, 'nextMove')}</span>
                    <ChevronRight size={16} />
                  </button>
                </div>

                {/* Live Engine Candidate Lines (clickable to branch!) */}
                {liveEval && liveEval.lines && liveEval.lines.length > 0 && !analyzing && (
                  <div className="engine-lines">
                    {liveEval.lines.slice(0, multiPv).map((ln) => (
                      <button
                        key={ln.multipv}
                        type="button"
                        className="engine-line-row"
                        onClick={() => ln.pv[0] && onPlayEngineMove(ln.pv[0])}
                        title={t(locale, 'variationHint')}
                      >
                        <span className="engine-line-score tabular">
                          {formatScore(ln.score)}
                        </span>
                        <span className="engine-line-pv truncate">
                          {ln.pvSan.join(' ')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Tree Move List */}
          <div className="move-list-wrap" ref={moveListWrapRef}>
            <div className="move-list">
              {moveRows.map((row) => (
                <React.Fragment key={row.moveNumber}>
                  <div className="move-pair-row">
                    <span className="move-num tabular">{row.moveNumber}.</span>

                    {row.white ? (
                      <MoveCell
                        node={row.white}
                        analysis={nodeAnalyses[row.white.id]}
                        active={currentNodeId === row.white.id}
                        activeRef={activeMoveRef}
                        onSelectNode={onSelectNode}
                      />
                    ) : (
                      <span className="move-cell-empty" />
                    )}

                    {row.black ? (
                      <MoveCell
                        node={row.black}
                        analysis={nodeAnalyses[row.black.id]}
                        active={currentNodeId === row.black.id}
                        activeRef={activeMoveRef}
                        onSelectNode={onSelectNode}
                      />
                    ) : (
                      <span className="move-cell-empty" />
                    )}
                  </div>

                  {renderVariationBranches(row.whiteVarRoots)}
                  {renderVariationBranches(row.blackVarRoots)}
                </React.Fragment>
              ))}

              {renderVariationBranches(trailingVarRoots)}
            </div>

            {!hasVariations && (
              <p className="sandbox-tip">{t(locale, 'sandboxTip')}</p>
            )}
          </div>

          {/* Bottom Chart + Playback Dock */}
          <div className="panel-bottom-dock">
            <EvalChart
              plies={game.plies}
              positionEvals={mainlinePosEvals}
              moveAnalyses={mainlineAnalyses}
              currentPly={currentMainlinePly}
              onSelectPly={onSelectMainlinePly}
            />

            <div className="dock-controls">
              <div className="nav-cluster">
                <button
                  type="button"
                  className="ctrl-btn"
                  onClick={onFirst}
                  disabled={!hasPrev}
                  aria-label="First move"
                >
                  <ChevronFirst size={18} />
                </button>
                <button
                  type="button"
                  className="ctrl-btn"
                  onClick={onPrev}
                  disabled={!hasPrev}
                  aria-label="Previous move"
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  className={`ctrl-btn ${autoplay ? 'is-active' : ''}`}
                  onClick={onToggleAutoplay}
                  disabled={!hasNext && !autoplay}
                  title={autoplay ? t(locale, 'autoplayStop') : t(locale, 'autoplayStart')}
                  aria-label={autoplay ? t(locale, 'autoplayStop') : t(locale, 'autoplayStart')}
                >
                  {autoplay ? <Pause size={16} /> : <Play size={16} />}
                </button>
                <button
                  type="button"
                  className="ctrl-btn"
                  onClick={onNext}
                  disabled={!hasNext}
                  aria-label="Next move"
                >
                  <ChevronRight size={18} />
                </button>
                <button
                  type="button"
                  className="ctrl-btn"
                  onClick={onLast}
                  disabled={!hasNext}
                  aria-label="Last move"
                >
                  <ChevronLast size={18} />
                </button>
              </div>

              <div className="dock-sub-actions">
                {hasErrors && (
                  <button
                    type="button"
                    className="ctrl-btn-text"
                    onClick={onJumpNextError}
                  >
                    <AlertTriangle size={13} />
                    <span>{t(locale, 'keyMomentNext')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="ctrl-btn-icon"
                  onClick={onToggleSound}
                  title={soundEnabled ? t(locale, 'soundOn') : t(locale, 'soundOff')}
                  aria-label={soundEnabled ? t(locale, 'soundOn') : t(locale, 'soundOff')}
                >
                  {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
                </button>
                <button
                  type="button"
                  className="ctrl-btn-icon"
                  onClick={onFlipBoard}
                  title={t(locale, 'flipBoard')}
                  aria-label={t(locale, 'flipBoard')}
                >
                  <ArrowUpDown size={15} />
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        /* Report Tab */
        <div className="report-scroll">
          {hasAnalysis && summary ? (
            <>
              <div className="report-card">
                <p className="report-intro">{summaryIntro}</p>
                <div className="accuracy-row">
                  <div className="acc-side">
                    <span className="acc-label truncate">{game.white}</span>
                    <span className="acc-value is-white tabular">
                      {summary.white.accuracy.toFixed(1)}%
                    </span>
                  </div>
                  <span className="acc-center-label">{t(locale, 'accuracy')}</span>
                  <div className="acc-side is-right">
                    <span className="acc-label truncate">{game.black}</span>
                    <span className="acc-value is-black tabular">
                      {summary.black.accuracy.toFixed(1)}%
                    </span>
                  </div>
                </div>
              </div>

              {/* Phase Accuracy */}
              <div className="report-card">
                <h3 className="report-card-title">{t(locale, 'phaseTitle')}</h3>
                <div className="stats-table">
                  {(
                    [
                      ['opening', 'phaseOpening'],
                      ['middlegame', 'phaseMiddlegame'],
                      ['endgame', 'phaseEndgame'],
                    ] as const
                  ).map(([key, labelKey]) => {
                    const wv = summary.white.phases[key];
                    const bv = summary.black.phases[key];
                    return (
                      <div key={key} className="stats-row">
                        <span className="stats-num tabular">
                          {wv !== null ? `${wv.toFixed(0)}%` : '—'}
                        </span>
                        <span className="stats-label">{t(locale, labelKey)}</span>
                        <span className="stats-num is-right tabular">
                          {bv !== null ? `${bv.toFixed(0)}%` : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Classification Counts */}
              <div className="report-card">
                <div className="stats-table">
                  {STAT_ORDER.map((cls) => {
                    const wCount = summary.white.counts[cls];
                    const bCount = summary.black.counts[cls];
                    return (
                      <div key={cls} className="stats-row">
                        <span className="stats-num tabular">{wCount}</span>
                        <span className="stats-label">
                          <MoveBadge cls={cls} size={18} />
                          {classificationLabel(locale, cls)}
                        </span>
                        <span className="stats-num is-right tabular">{bCount}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Key Moments Jump List */}
              <div className="report-card">
                <h3 className="report-card-title">{t(locale, 'keyMomentsTitle')}</h3>
                {keyMoments.length === 0 ? (
                  <p className="report-muted">{t(locale, 'noKeyMoments')}</p>
                ) : (
                  <div className="key-moments-list">
                    {keyMoments.map(({ node, analysis }) => {
                      const meta = CLASSIFICATION_META[analysis.classification];
                      return (
                        <button
                          key={node.id}
                          type="button"
                          className="key-moment-row"
                          onClick={() => {
                            onSelectNode(node.id);
                            setPanelTab('review');
                          }}
                        >
                          <span
                            className="cls-pill"
                            style={{ color: meta.color, backgroundColor: meta.bg }}
                          >
                            <MoveBadge cls={analysis.classification} size={18} />
                            {classificationLabel(locale, analysis.classification)}
                          </span>
                          <span className="key-moment-move">
                            <span className="tabular">
                              {node.color === 'w'
                                ? `${node.moveNumber}. `
                                : `${node.moveNumber}... `}
                            </span>
                            <SanText san={node.san} />
                          </span>
                          <span className="key-moment-best">
                            {analysis.bestMoveSan ? (
                              <>
                                → <SanText san={analysis.bestMoveSan} />
                              </>
                            ) : (
                              ''
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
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
          )}
        </div>
      )}
    </div>
  );
};

interface MoveCellProps {
  node: MoveNode;
  analysis?: MoveAnalysis;
  active: boolean;
  activeRef: React.MutableRefObject<HTMLButtonElement | null>;
  onSelectNode: (nodeId: string) => void;
}

const MoveCell: React.FC<MoveCellProps> = React.memo(({ node, analysis, active, activeRef, onSelectNode }) => {
  const cls = analysis?.classification;
  const showGlyph =
    cls === 'brilliant' ||
    cls === 'great' ||
    cls === 'miss' ||
    cls === 'blunder' ||
    cls === 'mistake' ||
    cls === 'inaccuracy' ||
    cls === 'best' ||
    cls === 'book';

  return (
    <button
      ref={active ? activeRef : undefined}
      type="button"
      className={`move-cell ${active ? 'is-active' : ''}`}
      onClick={() => onSelectNode(node.id)}
    >
      <span className="move-san">
        <SanText san={node.san} />
        {showGlyph && cls && <MoveBadge cls={cls} size={16} className="move-glyph-badge" />}
      </span>
      {node.clock && <span className="move-clock tabular">{node.clock}</span>}
    </button>
  );
});

MoveCell.displayName = 'MoveCell';
