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
  GitBranch,
  BarChart2,
  Compass,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import type {
  BoardThemeId,
  GameSummary,
  Locale,
  MoveAnalysis,
  MoveNode,
  MoveTree,
  ParsedGame,
  PositionEval,
} from '../types/chess';
import { CLASSIFICATION_META, formatScore } from '../lib/eval';
import { buildTacticalExplanation } from '../lib/explain';
import { gameResultAt } from '../lib/result';
import { classificationLabel, t } from '../i18n';
import { CandidateLines, type LinePreview } from './CandidateLines';
import { EvalChart } from './EvalChart';
import { SanText } from './MiniPieceIcon';
import { MoveBadge } from './MoveBadge';
import { MoveList } from './MoveList';
import { ReportView, gameVerdictText } from './ReportView';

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
  boardTheme: BoardThemeId;
  orientation: 'w' | 'b';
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
  onPlayLine: (uciMoves: string[]) => void;
  onPreviewLine: (preview: LinePreview | null) => void;
  onBackToMainline: () => void;
  onDeleteVariation: (nodeId: string) => void;
}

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
  boardTheme,
  orientation,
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
  onPlayLine,
  onPreviewLine,
  onBackToMainline,
  onDeleteVariation,
}) => {
  const [panelTab, setPanelTab] = useState<'review' | 'report'>('review');

  // A full analysis opens the report, which fills in as the engine works through the game.
  const wasAnalyzing = useRef(false);
  useEffect(() => {
    if (analyzing && !wasAnalyzing.current) setPanelTab('report');
    wasAnalyzing.current = analyzing;
  }, [analyzing]);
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

  const hasErrors = useMemo(() => {
    if (!tree) return false;
    return tree.mainlineIds.some((id) => {
      const cls = nodeAnalyses[id]?.classification;
      return cls === 'blunder' || cls === 'mistake' || cls === 'inaccuracy' || cls === 'miss';
    });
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
  const gameResult = gameResultAt(tree, currentNode, game);
  // Stored lines show at once; the live search replaces them as it goes deeper.
  const storedEval = nodeEvals[currentNode.id];
  const liveHasLines = Boolean(liveEval?.lines && liveEval.lines.length > 0);
  const candidateLines = gameResult
    ? []
    : liveHasLines
    ? liveEval!.lines!
    : storedEval?.lines ?? [];
  const candidateDepth = liveHasLines ? liveEval!.depth : storedEval?.depth ?? 0;
  const nextMainline = currentNode.isMainline
    ? currentNode.children.map((id) => tree.nodes[id]).find((n) => n?.isMainline)
    : undefined;
  const playedUci = nextMainline?.uci ?? null;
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

  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 0;

  const summaryIntro = gameVerdictText(locale, tree, summary, nodeAnalyses);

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
              ? liveEval.depth < 100
                ? `Stockfish 19 · depth=${liveEval.depth}`
                : 'Stockfish 19'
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
                    {(gameResult || currentEval) && (
                      <span className={`score-chip tabular ${gameResult ? 'is-result' : ''}`}>
                        {gameResult ? gameResult.text : formatScore(currentEval!.score)}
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

              </>
            )}
          </div>

          {/* Engine candidates for the side to move (click to try, hover to preview) */}
          {!retryState && !analyzing && candidateLines.length > 0 && (
            <CandidateLines
              locale={locale}
              fen={currentNode.fen}
              lines={candidateLines}
              depth={candidateDepth}
              maxLines={multiPv}
              playedUci={playedUci}
              onPlayLine={onPlayLine}
              onPreview={onPreviewLine}
            />
          )}

          {/* Tree Move List */}
          <MoveList
            locale={locale}
            tree={tree}
            currentNodeId={currentNodeId}
            nodeAnalyses={nodeAnalyses}
            onSelectNode={onSelectNode}
            onDeleteVariation={onDeleteVariation}
          />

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
        <ReportView
          locale={locale}
          game={game}
          tree={tree}
          summary={summary}
          nodeEvals={nodeEvals}
          nodeAnalyses={nodeAnalyses}
          analyzing={analyzing}
          progress={progress}
          analysisDepth={analysisDepth}
          boardTheme={boardTheme}
          orientation={orientation}
          atStart={currentNode.ply === 0}
          onStartAnalyze={onStartAnalyze}
          onPickNode={(id) => {
            onSelectNode(id);
            setPanelTab('review');
          }}
          onStartReview={() => {
            if (currentNode.ply === 0) onNext();
            setPanelTab('review');
          }}
        />
      )}
    </div>
  );
};
