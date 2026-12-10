import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  CornerUpLeft,
  Ellipsis,
  ExternalLink,
  FileBarChart,
  GitBranch,
  ListTree,
  Menu,
  MessageSquareText,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings,
  Share2,
  SkipBack,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type {
  BoardThemeId,
  EngineScore,
  GameSummary,
  Locale,
  MoveAnalysis,
  MoveClassification,
  MoveNode,
  MoveTree,
  ParsedGame,
  PieceType,
  PositionEval,
} from '../types/chess';
import { CLASSIFICATION_META, formatScore } from '../lib/eval';
import { buildTacticalExplanation } from '../lib/explain';
import { getNextNodeId } from '../lib/tree';
import { classificationLabel, t } from '../i18n';
import { ChessBoard, type BoardArrow } from './ChessBoard';
import { EvalBar } from './EvalBar';
import { CandidateLines } from './CandidateLines';
import { gameResultAt } from '../lib/result';
import { EvalChart } from './EvalChart';
import { CapturedStrip } from './CapturedStrip';
import { SanText } from './MiniPieceIcon';
import { MoveBadge } from './MoveBadge';
import { MoveList } from './MoveList';
import { ReportView, gameVerdictText } from './ReportView';
import type { RetryState } from './ReviewPanel';

export interface PhonePlayer {
  name: string;
  rating?: string | number | null;
  clock: string | null;
  isWhite: boolean;
  capturedPieces: PieceType[];
  advantage: number;
}

interface PhoneReviewProps {
  locale: Locale;
  boardTheme: BoardThemeId;
  soundEnabled: boolean;
  multiPv: number;
  analysisDepth: number;
  game: ParsedGame | null;
  tree: MoveTree | null;
  currentNodeId: string;
  nodeEvals: Record<string, PositionEval>;
  nodeAnalyses: Record<string, MoveAnalysis>;
  summary: GameSummary | null;
  analyzing: boolean;
  evaluatingVariation: boolean;
  progress: { current: number; total: number };
  engineStatus: 'loading' | 'ready' | 'error';
  /** Live engine result for the position on the board (null when it belongs to another one). */
  /** The one engine result shown for the current position (see pickShownEval). */
  shownEval: PositionEval | null;
  retryState: RetryState | null;
  autoplay: boolean;
  loadingGames: boolean;
  orientation: 'w' | 'b';
  fen: string;
  lastMove: { from: string; to: string } | null;
  arrows: BoardArrow[];
  moveBadge: { square: string; classification: MoveClassification } | null;
  score: EngineScore | null;
  topPlayer: PhonePlayer;
  bottomPlayer: PhonePlayer;
  linesOpen: boolean;
  onToggleLines: () => void;
  onUserMove: (from: string, to: string, promotion?: string) => boolean;
  onOpenGames: () => void;
  onOpenSettings: (tab: 'engine' | 'board') => void;
  onShare: () => void;
  onCopyPgn: () => void;
  onStartAnalyze: () => void;
  onStopAnalyze: () => void;
  onSelectNode: (nodeId: string) => void;
  onSelectMainlinePly: (ply: number) => void;
  onPrev: () => void;
  onNext: () => void;
  canNext: boolean;
  onFirst: () => void;
  onToggleAutoplay: () => void;
  onJumpNextError: () => void;
  /** Tells the app whether a sheet or menu is open (for the back button). */
  onOverlayChange: (open: boolean) => void;
  /** Bumped by the app when the back button should close the sheet and menu. */
  closeTick: number;
  onFlipBoard: () => void;
  onToggleSound: () => void;
  onShowBestLine: () => void;
  onStartRetry: () => void;
  onQuitRetry: () => void;
  onPlayEngineMove: (uci: string) => void;
  onBackToMainline: () => void;
  onDeleteVariation: (nodeId: string) => void;
}

const BAD: ReadonlySet<MoveClassification> = new Set<MoveClassification>([
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
]);

const STRIP_BADGES: ReadonlySet<MoveClassification> = new Set<MoveClassification>([
  'brilliant',
  'great',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
]);

type SheetTab = 'moves' | 'graph' | 'report';

/** Tap-guard timing: how long a just-changed spot ignores taps, and the most it can be extended. */
const GUARD_MS = 380;
const GUARD_MAX_MS = 1200;
const GUARD_RADIUS = 60;

/**
 * Phone review screen that never scrolls: coach strip, board, one line of moves and a fixed
 * bottom bar whose previous / next buttons never change place. Everything else lives in a
 * bottom sheet.
 */
export const PhoneReview: React.FC<PhoneReviewProps> = (props) => {
  const {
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
    engineStatus,
    shownEval,
    retryState,
    autoplay,
    linesOpen,
  } = props;

  const [sheet, setSheet] = useState<SheetTab | null>(null);
  const [lastTab, setLastTab] = useState<SheetTab>('moves');
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmReanalyze, setConfirmReanalyze] = useState(false);
  // Tap guards. A panel that opens or closes, or a button that turns into another one, must not
  // catch the second tap of a double tap that was meant for what was there a moment ago.
  const lastDownRef = useRef({ x: -999, y: -999 });
  const guardAllRef = useRef({ until: 0, hardUntil: 0, x: -999, y: -999 });
  const guardMidRef = useRef({ until: 0, hardUntil: 0 });
  const guardNextRef = useRef({ until: 0, hardUntil: 0 });
  const confirmAtRef = useRef(0);
  const sheetDragRef = useRef<number | null>(null);
  const [coachOpen, setCoachOpen] = useState(false);
  const [coachLines, setCoachLines] = useState(2);
  const [lineRows, setLineRows] = useState(2);
  const [coachClamped, setCoachClamped] = useState(false);
  const coachTextRef = useRef<HTMLSpanElement | null>(null);
  const coachSlotRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const activeChipRef = useRef<HTMLButtonElement | null>(null);
  const firstStripScrollRef = useRef(true);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);

  // The page itself must not scroll or bounce while this screen is mounted.
  useEffect(() => {
    document.documentElement.classList.add('ph-lock');
    return () => document.documentElement.classList.remove('ph-lock');
  }, []);

  // How many explanation lines fit in the coach strip on this phone.
  useLayoutEffect(() => {
    const el = coachSlotRef.current;
    if (!el) return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      setCoachLines(Math.max(2, Math.floor((h - 39) / 18)));
      // Three engine rows need 26px each plus 2px between them and a little air around the list.
      setLineRows(h >= 86 ? 3 : 2);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setCoachOpen(false);
  }, [currentNodeId, linesOpen, retryState]);

  // Does the explanation overflow the strip? Then offer "more".
  useLayoutEffect(() => {
    const el = coachTextRef.current;
    setCoachClamped(Boolean(el && !coachOpen && el.scrollHeight > el.clientHeight + 1));
  });

  const overlayOpen = Boolean(sheet) || menuOpen;
  const { onOverlayChange, closeTick } = props;

  useEffect(() => {
    onOverlayChange(overlayOpen);
  }, [onOverlayChange, overlayOpen]);

  useEffect(() => () => onOverlayChange(false), [onOverlayChange]);

  useEffect(() => {
    if (closeTick === 0) return;
    setSheet(null);
    setMenuOpen(false);
  }, [closeTick]);

  const firstOverlayRef = useRef(true);
  useLayoutEffect(() => {
    if (firstOverlayRef.current) {
      firstOverlayRef.current = false;
      return;
    }
    // Only the spot that was just tapped is protected; taps elsewhere go through at once.
    const now = performance.now();
    guardAllRef.current = {
      until: now + GUARD_MS,
      hardUntil: now + GUARD_MAX_MS,
      x: lastDownRef.current.x,
      y: lastDownRef.current.y,
    };
  }, [overlayOpen]);

  useEffect(() => {
    if (sheet) setLastTab(sheet);
  }, [sheet]);

  useEffect(() => {
    if (!menuOpen) setConfirmReanalyze(false);
  }, [menuOpen]);

  useEffect(() => {
    if (!confirmReanalyze) return;
    const timer = window.setTimeout(() => setConfirmReanalyze(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmReanalyze]);

  useEffect(() => {
    if (!sheet && !menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSheet(null);
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet, menuOpen]);

  const currentNode: MoveNode | null = tree ? tree.nodes[currentNodeId] ?? tree.nodes[tree.rootId] : null;
  const parentNode = tree && currentNode?.parentId ? tree.nodes[currentNode.parentId] : null;
  const isVariation = Boolean(currentNode && !currentNode.isMainline);
  const analysis = currentNode && currentNode.ply > 0 ? nodeAnalyses[currentNode.id] : undefined;
  const cls = analysis?.classification;
  const isBad = Boolean(cls && BAD.has(cls));
  const hasPrev = Boolean(currentNode?.parentId);
  const hasAnalysis = summary !== null && summary.analyzedPlies > 0;
  const isComplete =
    summary !== null && summary.totalPlies > 0 && summary.analyzedPlies >= summary.totalPlies;

  // The line the board is on: moves played so far, then where "next" would lead.
  const lineNodes = useMemo(() => {
    if (!tree) return [] as MoveNode[];
    const path: MoveNode[] = [];
    let cur: MoveNode | undefined = tree.nodes[currentNodeId];
    while (cur && cur.parentId) {
      path.unshift(cur);
      cur = tree.nodes[cur.parentId];
    }
    let nextId = getNextNodeId(tree, currentNodeId);
    let guard = 0;
    while (nextId && guard++ < 2000) {
      const n: MoveNode | undefined = tree.nodes[nextId];
      if (!n) break;
      path.push(n);
      nextId = getNextNodeId(tree, nextId);
    }
    return path;
  }, [tree, currentNodeId]);

  // Keep the current move in the middle of the strip without touching page scroll.
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const first = firstStripScrollRef.current;
    firstStripScrollRef.current = false;
    const chip = activeChipRef.current;
    const left = chip
      ? chip.offsetLeft - strip.clientWidth / 2 + chip.offsetWidth / 2
      : 0;
    strip.scrollTo({ left: Math.max(0, left), behavior: first ? 'auto' : 'smooth' });
  }, [currentNodeId, lineNodes.length]);

  const { mainlinePosEvals, mainlineAnalyses, currentMainlinePly, hasErrors } = useMemo(() => {
    const posMap: Record<number, PositionEval> = {};
    const anMap: Record<number, MoveAnalysis> = {};
    let errors = false;
    if (!tree) {
      return { mainlinePosEvals: posMap, mainlineAnalyses: anMap, currentMainlinePly: 0, hasErrors: false };
    }
    for (const id of tree.mainlineIds) {
      const n = tree.nodes[id];
      if (!n) continue;
      if (nodeEvals[id]) posMap[n.ply] = nodeEvals[id];
      const an = nodeAnalyses[id];
      if (an) {
        anMap[n.ply] = an;
        if (BAD.has(an.classification)) errors = true;
      }
    }
    let cur: MoveNode | undefined = tree.nodes[currentNodeId];
    while (cur && !cur.isMainline && cur.parentId) cur = tree.nodes[cur.parentId];
    return {
      mainlinePosEvals: posMap,
      mainlineAnalyses: anMap,
      currentMainlinePly: cur?.ply ?? 0,
      hasErrors: errors,
    };
  }, [tree, nodeEvals, nodeAnalyses, currentNodeId]);

  const closeSheetThen = (fn: () => void) => () => {
    setSheet(null);
    fn();
  };

  const pickNode = (id: string) => {
    setSheet(null);
    props.onSelectNode(id);
  };

  /* ---------- Coach strip ---------- */

  const moveLabel =
    currentNode && currentNode.ply > 0 ? (
      <>
        <span className="tabular">
          {currentNode.color === 'w' ? `${currentNode.moveNumber}. ` : `${currentNode.moveNumber}... `}
        </span>
        <SanText san={currentNode.san} color={currentNode.color} />
      </>
    ) : (
      t(locale, 'startPosition')
    );

  let coachText: string;
  if (!game || !currentNode) {
    coachText = props.loadingGames ? t(locale, 'searching') : t(locale, 'noGamesYet');
  } else if (currentNode.ply === 0) {
    if (engineStatus === 'error') coachText = t(locale, 'errEngine');
    else if (analyzing) {
      coachText = t(locale, 'phAnalyzing', { current: progress.current, total: progress.total });
    } else if (isComplete && summary) {
      coachText = `${t(locale, 'phAccuracyLine', {
        w: summary.white.accuracy.toFixed(0),
        b: summary.black.accuracy.toFixed(0),
      })} ${gameVerdictText(locale, tree, summary, nodeAnalyses)}`;
    } else {
      coachText = game.opening || t(locale, 'sandboxTip');
    }
  } else if (analysis && parentNode) {
    coachText = buildTacticalExplanation({
      locale,
      node: currentNode,
      parentFen: parentNode.fen,
      analysis,
    });
    if (isBad && analysis.bestMoveSan && !coachText.includes(analysis.bestMoveSan)) {
      coachText += ` ${t(locale, 'phBetterWas', { move: analysis.bestMoveSan })}`;
    }
  } else if (analyzing) {
    coachText = t(locale, 'phAnalyzing', { current: progress.current, total: progress.total });
  } else if (evaluatingVariation) {
    coachText = t(locale, 'variationEvaluating');
  } else if (engineStatus === 'loading') {
    coachText = t(locale, 'engineLoading');
  } else {
    coachText = t(locale, 'variationHint');
  }

  const lines = shownEval?.lines ?? [];
  const showLines = linesOpen && !retryState && Boolean(game);
  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.current / progress.total) * 100)) : 0;

  const gameResult = gameResultAt(tree, currentNode, game);
  // The game's own next move from here, to mark it among the engine candidates.
  const nextMainline =
    tree && currentNode?.isMainline
      ? currentNode.children.map((id) => tree.nodes[id]).find((n) => n?.isMainline)
      : undefined;
  const playedUci = nextMainline?.uci ?? null;
  // During a retry the board shows the position before the move, so no result there.
  const boardResult = retryState && retryState.status !== 'correct' ? null : gameResult;
  const scoreText = gameResult ? gameResult.text : formatScore(props.score);

  const coach = retryState ? (
    <div className={`ph-coach is-retry is-${retryState.status}`}>
      <span className="ph-coach-icon">
        {retryState.status === 'correct' ? (
          <CheckCircle2 size={22} />
        ) : retryState.status === 'wrong' ? (
          <XCircle size={22} />
        ) : (
          <RefreshCw size={20} />
        )}
      </span>
      <div className="ph-coach-body">
        <div className="ph-coach-title">{t(locale, 'retryMove')}</div>
        <p className="ph-coach-text" style={{ WebkitLineClamp: coachLines }}>
          {retryState.status === 'prompt'
            ? t(locale, 'retryPrompt')
            : retryState.status === 'correct'
            ? t(locale, 'retryCorrect', { move: retryState.triedSan ?? '' })
            : t(locale, 'retryWrong', { move: retryState.triedSan ?? '' })}
        </p>
      </div>
    </div>
  ) : (
    <div className={`ph-coach ${coachOpen ? 'is-open' : ''} ${isVariation ? 'is-variation' : ''}`}>
      {showLines ? (
        <div className="ph-lines">
          {lines.length === 0 ? (
            <span className="ph-lines-empty">{t(locale, 'phThinking')}</span>
          ) : (
            <CandidateLines
              locale={locale}
              fen={props.fen}
              lines={lines}
              depth={0}
              maxLines={Math.min(lineRows, props.multiPv)}
              playedUci={playedUci}
              compact
              onPlayLine={(ucis) => ucis[0] && props.onPlayEngineMove(ucis[0])}
            />
          )}
        </div>
      ) : (
        <>
          <span className="ph-coach-icon">
            {cls ? (
              <MoveBadge cls={cls} size={26} />
            ) : isVariation ? (
              <GitBranch size={18} />
            ) : (
              <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" width={22} height={22} />
            )}
          </span>
          <button
            type="button"
            className="ph-coach-body"
            onClick={() => setCoachOpen((o) => !o)}
            aria-expanded={coachOpen}
          >
            <span className="ph-coach-title">
              <span className="ph-coach-move">{moveLabel}</span>
              {cls && (
                <span className="ph-coach-cls" style={{ color: CLASSIFICATION_META[cls].color }}>
                  {classificationLabel(locale, cls)}
                </span>
              )}
              {!cls && isVariation && (
                <span className="ph-coach-cls is-variation">{t(locale, 'variationMode')}</span>
              )}
            </span>
            <span
              ref={coachTextRef}
              className="ph-coach-text"
              style={coachOpen ? undefined : { WebkitLineClamp: coachLines }}
            >
              {coachText}
            </span>
            {coachClamped && <span className="ph-coach-more">{t(locale, 'phReadMore')}</span>}
          </button>
        </>
      )}
      {game && (
        <button
          type="button"
          className={`ph-score ${showLines ? 'is-on' : ''}`}
          onClick={props.onToggleLines}
          aria-pressed={showLines}
          aria-label={showLines ? t(locale, 'phLinesHide') : t(locale, 'phLinesShow')}
        >
          {/* With the lines open every row already ends in its own score: no second number here. */}
          {showLines ? (
            <MessageSquareText size={19} aria-hidden="true" />
          ) : (
            <span className="ph-score-num tabular">{scoreText}</span>
          )}
          <span className="ph-score-label">
            {showLines ? t(locale, 'phExplainLabel') : t(locale, 'phLinesLabel')}
          </span>
        </button>
      )}
    </div>
  );

  /* ---------- Bottom bar ---------- */

  // A set-up position (from a picture or the board editor) has no game moves to review.
  const positionOnly = Boolean(game && game.plies.length <= 1);
  const needsAnalysis =
    Boolean(game && tree) && !positionOnly && !hasAnalysis && !analyzing && engineStatus !== 'error';
  const midKind = !game || !tree
    ? 'pick'
    : retryState
    ? 'retry'
    : isVariation
    ? 'variation'
    : isBad && analysis?.bestMoveUci
    ? 'bad'
    : 'sheet';
  const nextKind = autoplay
    ? 'pause'
    : needsAnalysis
    ? 'analyze'
    : !props.canNext && hasAnalysis && Boolean(game)
    ? 'report'
    : 'next';

  const firstKindRef = useRef(true);
  useLayoutEffect(() => {
    const now = performance.now();
    guardMidRef.current = { until: now + GUARD_MS, hardUntil: now + GUARD_MAX_MS };
  }, [midKind]);
  useLayoutEffect(() => {
    if (firstKindRef.current) {
      firstKindRef.current = false;
      return;
    }
    const now = performance.now();
    guardNextRef.current = { until: now + GUARD_MS, hardUntil: now + GUARD_MAX_MS };
  }, [nextKind]);

  // A swallowed tap restarts the wait (up to a cap), so a run of fast taps does not get through:
  // a tap made after a short pause counts as meant for the new control.
  const blocked = (ref: React.MutableRefObject<{ until: number; hardUntil: number }>) => {
    const now = performance.now();
    if (now >= ref.current.until) return false;
    ref.current.until = Math.min(now + GUARD_MS, ref.current.hardUntil);
    return true;
  };

  const mid = (fn: () => void) => () => {
    if (blocked(guardMidRef)) return;
    fn();
  };

  const toggleSheet = () => setSheet((cur) => (cur ? null : lastTab));

  let middle: React.ReactNode;
  if (midKind === 'pick') {
    middle = (
      <button type="button" className="ph-mid-btn" onClick={mid(props.onOpenGames)}>
        <span>{t(locale, 'phPickGame')}</span>
      </button>
    );
  } else if (midKind === 'retry') {
    middle = (
      <button type="button" className="ph-mid-btn" onClick={mid(props.onQuitRetry)}>
        <CornerUpLeft size={15} />
        <span>
          {retryState?.status === 'correct' ? t(locale, 'phBackFromRetry') : t(locale, 'phQuitRetry')}
        </span>
      </button>
    );
  } else if (midKind === 'variation') {
    middle = (
      <button type="button" className="ph-mid-btn" onClick={mid(props.onBackToMainline)}>
        <CornerUpLeft size={15} />
        <span>{t(locale, 'backToMainline')}</span>
      </button>
    );
  } else if (midKind === 'bad') {
    middle = (
      <>
        <button type="button" className="ph-mid-btn" onClick={mid(props.onShowBestLine)}>
          <Sparkles size={14} />
          <span>{t(locale, 'phBest')}</span>
        </button>
        <button type="button" className="ph-mid-btn" onClick={mid(props.onStartRetry)}>
          <RefreshCw size={14} />
          <span>{t(locale, 'retryMove')}</span>
        </button>
      </>
    );
  } else {
    middle = (
      <button
        type="button"
        className={`ph-mid-btn ${sheet ? 'is-open' : ''}`}
        onClick={mid(toggleSheet)}
        aria-expanded={Boolean(sheet)}
      >
        <span>{t(locale, 'phSheet')}</span>
        <ChevronUp size={15} />
      </button>
    );
  }

  const onNextSlot = () => {
    if (blocked(guardNextRef)) return;
    if (nextKind === 'pause') props.onToggleAutoplay();
    else if (nextKind === 'analyze') props.onStartAnalyze();
    else if (nextKind === 'report') setSheet('report');
    else props.onNext();
  };

  // Swallow taps for a moment after a panel opens or closes (see the guard refs above).
  const swallowIfGuarded = (e: React.MouseEvent | React.PointerEvent) => {
    const now = performance.now();
    const g = guardAllRef.current;
    const sameSpot = Math.hypot(e.clientX - g.x, e.clientY - g.y) < GUARD_RADIUS;
    if (now < g.until && sameSpot) {
      // Only a new press extends the wait; the click that follows it must not extend it twice.
      if (e.type === 'pointerdown') g.until = Math.min(now + GUARD_MS, g.hardUntil);
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (e.type === 'pointerdown') lastDownRef.current = { x: e.clientX, y: e.clientY };
  };

  const renderPlayer = (p: PhonePlayer) => (
    <div className="ph-pl">
      <div className="ph-pl-info">
        <span className={`side-dot ${p.isWhite ? 'is-white' : 'is-black'}`} />
        <span className="ph-pl-name truncate">{p.name}</span>
        {p.rating ? <span className="ph-pl-rating tabular">({p.rating})</span> : null}
        <CapturedStrip pieces={p.capturedPieces} advantage={p.advantage} color={p.isWhite ? 'b' : 'w'} />
      </div>
      {p.clock && <span className="ph-pl-clock tabular">{p.clock}</span>}
    </div>
  );

  return (
    <div
      className="ph-shell"
      onClickCapture={swallowIfGuarded}
      onPointerDownCapture={swallowIfGuarded}
    >
      <header className="ph-head">
        <button type="button" className="ph-head-btn" onClick={props.onOpenGames}>
          <Menu size={18} />
          <span>{t(locale, 'phGames')}</span>
        </button>
        <div className={`ph-title truncate ${analyzing ? 'is-busy' : ''}`}>
          {analyzing
            ? t(locale, 'phAnalyzingShort', { current: progress.current, total: progress.total })
            : game
            ? `${game.white} · ${game.black}`
            : t(locale, 'appName')}
        </div>
        <button
          type="button"
          className="ph-head-btn is-icon"
          onClick={() => setMenuOpen((o) => !o)}
          aria-label={t(locale, 'phMore')}
          aria-expanded={menuOpen}
        >
          <Ellipsis size={20} />
        </button>
        {analyzing && (
          <div className="ph-progress" aria-hidden="true">
            <div className="ph-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </header>

      <div className="ph-coach-slot" ref={coachSlotRef}>
        {coach}
      </div>

      {renderPlayer(props.topPlayer)}

      <div className="ph-board-row">
        <EvalBar score={props.score} orientation={props.orientation} result={boardResult} />
        <div className="ph-board">
          <ChessBoard
            fen={props.fen}
            orientation={props.orientation}
            theme={props.boardTheme}
            lastMove={props.lastMove}
            arrows={props.arrows}
            moveBadge={props.moveBadge}
            result={boardResult}
            onUserMove={props.onUserMove}
          />
        </div>
      </div>

      {renderPlayer(props.bottomPlayer)}

      <div className="ph-strip-row">
        <div
          className="ph-strip"
          ref={stripRef}
          onPointerDown={(e) => {
            swipeRef.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const s = swipeRef.current;
            if (!s || !game) return;
            const dx = e.clientX - s.x;
            const dy = e.clientY - s.y;
            if (dy < -26 && Math.abs(dy) > Math.abs(dx) * 1.5) {
              swipeRef.current = null;
              setSheet('moves');
            }
          }}
          onPointerUp={() => {
            swipeRef.current = null;
          }}
          onPointerCancel={() => {
            swipeRef.current = null;
          }}
        >
          {lineNodes.map((n) => (
            <StripChip
              key={n.id}
              node={n}
              active={n.id === currentNodeId}
              cls={nodeAnalyses[n.id]?.classification}
              activeRef={activeChipRef}
              onSelectNode={props.onSelectNode}
            />
          ))}
        </div>
        <button
          type="button"
          className="ph-strip-open"
          onClick={toggleSheet}
          disabled={!game}
          aria-label={t(locale, 'phSheet')}
        >
          <ListTree size={17} />
        </button>
      </div>

      {game && (
        <div className="ph-graph">
          <EvalChart
            plies={game.plies}
            positionEvals={mainlinePosEvals}
            moveAnalyses={mainlineAnalyses}
            currentPly={currentMainlinePly}
            onSelectPly={props.onSelectMainlinePly}
          />
        </div>
      )}

      <div className="ph-bar">
        <button
          type="button"
          className="ph-prev"
          onClick={props.onPrev}
          disabled={!hasPrev && !retryState}
          aria-label={t(locale, 'phPrev')}
        >
          <ChevronLeft size={22} />
        </button>
        <div className="ph-mid">{middle}</div>
        <button
          type="button"
          className={`ph-next ${nextKind === 'report' ? 'is-report' : ''}`}
          onClick={onNextSlot}
          disabled={nextKind === 'next' && !props.canNext}
        >
          {nextKind === 'pause' ? (
            <>
              <Pause size={17} />
              <span>{t(locale, 'autoplayStop')}</span>
            </>
          ) : nextKind === 'analyze' ? (
            <>
              <Play size={16} />
              <span>{t(locale, 'phAnalyze')}</span>
            </>
          ) : nextKind === 'report' ? (
            <>
              <FileBarChart size={17} />
              <span>{t(locale, 'phReport')}</span>
            </>
          ) : (
            <>
              <span>{t(locale, 'phNext')}</span>
              <ChevronRight size={20} />
            </>
          )}
        </button>
      </div>

      {menuOpen && (
        <div className="ph-menu-backdrop" onClick={() => setMenuOpen(false)}>
          <div className="ph-menu" role="menu" onClick={(e) => e.stopPropagation()}>
            {game && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    props.onShare();
                  }}
                >
                  <Share2 size={16} />
                  <span>{t(locale, 'shareAnalysis')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    props.onCopyPgn();
                  }}
                >
                  <Copy size={16} />
                  <span>{t(locale, 'copyPgn')}</span>
                </button>
                {game.url && (
                  <a
                    role="menuitem"
                    href={game.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setMenuOpen(false)}
                  >
                    <ExternalLink size={16} />
                    <span>{t(locale, 'openOnChessCom')}</span>
                  </a>
                )}
              </>
            )}
            <button type="button" role="menuitem" onClick={props.onToggleSound}>
              {props.soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
              <span>{props.soundEnabled ? t(locale, 'soundOn') : t(locale, 'soundOff')}</span>
            </button>
            {game &&
              !positionOnly &&
              (analyzing ? (
                <button type="button" role="menuitem" onClick={props.onStopAnalyze}>
                  <Square size={14} />
                  <span>{t(locale, 'stopReview')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  className={confirmReanalyze ? 'is-confirm' : ''}
                  disabled={engineStatus === 'error'}
                  onClick={() => {
                    // Throwing away a finished analysis takes a second, deliberate tap.
                    const now = performance.now();
                    if (hasAnalysis && !confirmReanalyze) {
                      confirmAtRef.current = now;
                      setConfirmReanalyze(true);
                      return;
                    }
                    if (hasAnalysis && now - confirmAtRef.current < 700) return;
                    setMenuOpen(false);
                    props.onStartAnalyze();
                  }}
                >
                  {hasAnalysis ? <RotateCcw size={15} /> : <Play size={15} />}
                  <span>
                    {confirmReanalyze
                      ? t(locale, 'phConfirmAgain')
                      : hasAnalysis
                      ? t(locale, 'reAnalyze')
                      : t(locale, 'phAnalyze')}
                  </span>
                </button>
              ))}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                props.onOpenSettings('engine');
              }}
            >
              <Settings size={16} />
              <span>{t(locale, 'settings')}</span>
            </button>
          </div>
        </div>
      )}

      {sheet && game && tree && (
        <div className="ph-sheet-backdrop" onClick={() => setSheet(null)}>
          <div
            className={`ph-sheet ${sheet === 'report' ? 'is-tall' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label={t(locale, 'phSheet')}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="ph-sheet-top"
              onPointerDown={(e) => {
                sheetDragRef.current = e.clientY;
              }}
              onPointerMove={(e) => {
                const y0 = sheetDragRef.current;
                if (y0 !== null && e.clientY - y0 > 44) {
                  sheetDragRef.current = null;
                  setSheet(null);
                }
              }}
              onPointerUp={() => {
                sheetDragRef.current = null;
              }}
              onPointerCancel={() => {
                sheetDragRef.current = null;
              }}
            >
            <button
              type="button"
              className="ph-sheet-grab"
              onClick={() => setSheet(null)}
              aria-label={t(locale, 'close')}
            />
            <div className="ph-sheet-head">
              <div className="ph-tabs" role="tablist">
                {(
                  [
                    ['moves', 'tabMoves'],
                    ['graph', 'phTabGraph'],
                    ['report', 'tabSummary'],
                  ] as const
                ).map(([key, labelKey]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={sheet === key}
                    className={`ph-tab ${sheet === key ? 'is-active' : ''}`}
                    onClick={() => setSheet(key)}
                  >
                    {t(locale, labelKey)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="ph-sheet-close"
                onClick={() => setSheet(null)}
                aria-label={t(locale, 'close')}
              >
                <X size={18} />
              </button>
            </div>
            </div>

            <div className="ph-sheet-body">
              {sheet === 'moves' && (
                <MoveList
                  locale={locale}
                  tree={tree}
                  currentNodeId={currentNodeId}
                  nodeAnalyses={nodeAnalyses}
                  onSelectNode={pickNode}
                  onDeleteVariation={props.onDeleteVariation}
                />
              )}
              {sheet === 'graph' && (
                <div className="ph-sheet-graph">
                  <EvalChart
                    plies={game.plies}
                    positionEvals={mainlinePosEvals}
                    moveAnalyses={mainlineAnalyses}
                    currentPly={currentMainlinePly}
                    onSelectPly={(ply) => {
                      setSheet(null);
                      props.onSelectMainlinePly(ply);
                    }}
                  />
                  {hasAnalysis && summary && (
                    <div className="ph-graph-acc">
                      <span className="truncate">
                        <span className="side-dot is-white" /> {game.white}
                        <b className="tabular">{summary.white.accuracy.toFixed(1)}%</b>
                      </span>
                      <span className="truncate">
                        <span className="side-dot is-black" /> {game.black}
                        <b className="tabular">{summary.black.accuracy.toFixed(1)}%</b>
                      </span>
                    </div>
                  )}
                </div>
              )}
              {sheet === 'report' && (
                <ReportView
                  locale={locale}
                  game={game}
                  tree={tree}
                  summary={summary}
                  nodeEvals={nodeEvals}
                  nodeAnalyses={nodeAnalyses}
                  analyzing={analyzing}
                  progress={progress}
                  analysisDepth={props.analysisDepth}
                  boardTheme={props.boardTheme}
                  orientation={props.orientation}
                  onStartAnalyze={props.onStartAnalyze}
                  onPickNode={pickNode}
                />
              )}
            </div>

            <div className="ph-tools" hidden={sheet === 'report'}>
              <button
                type="button"
                className="ph-tool"
                onClick={closeSheetThen(props.onJumpNextError)}
                disabled={!hasErrors}
              >
                <AlertTriangle size={16} />
                <span>{t(locale, 'keyMomentNext')}</span>
              </button>
              <button type="button" className="ph-tool" onClick={closeSheetThen(props.onFlipBoard)}>
                <ArrowUpDown size={16} />
                <span>{t(locale, 'flipBoard')}</span>
              </button>
              <button
                type="button"
                className="ph-tool"
                onClick={closeSheetThen(props.onFirst)}
                disabled={!hasPrev}
              >
                <SkipBack size={16} />
                <span>{t(locale, 'phFirst')}</span>
              </button>
              <button
                type="button"
                className={`ph-tool ${autoplay ? 'is-on' : ''}`}
                onClick={closeSheetThen(props.onToggleAutoplay)}
              >
                {autoplay ? <Pause size={16} /> : <Play size={16} />}
                <span>{autoplay ? t(locale, 'autoplayStop') : t(locale, 'autoplayStart')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

interface StripChipProps {
  node: MoveNode;
  active: boolean;
  cls?: MoveClassification;
  activeRef: React.MutableRefObject<HTMLButtonElement | null>;
  onSelectNode: (nodeId: string) => void;
}

const StripChip: React.FC<StripChipProps> = React.memo(
  ({ node, active, cls, activeRef, onSelectNode }) => (
    <button
      ref={active ? activeRef : undefined}
      type="button"
      className={`ph-chip ${active ? 'is-active' : ''} ${node.isMainline ? '' : 'is-variation'}`}
      onClick={() => onSelectNode(node.id)}
    >
      {node.color === 'w' && <span className="ph-chip-num tabular">{node.moveNumber}.</span>}
      <SanText san={node.san} color={node.color} />
      {cls && STRIP_BADGES.has(cls) && <MoveBadge cls={cls} size={14} />}
    </button>
  )
);

StripChip.displayName = 'StripChip';
