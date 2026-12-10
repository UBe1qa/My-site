import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Share2,
  Settings,
  Copy,
  List,
  BarChart3,
  FolderOpen,
  X,
  Camera,
} from 'lucide-react';
import type {
  AppSettings,
  ChessComGameItem,
  MoveAnalysis,
  MoveNode,
  MoveTree,
  ParsedGame,
  PositionEval,
} from './types/chess';
import { addRecentUser, loadSettings, saveSettings } from './lib/settings';
import {
  ChessComApiError,
  fetchArchiveGames,
  fetchUserArchives,
} from './lib/chesscom';
import { parsePgnToGame, SAMPLE_OPERA_PGN } from './lib/pgn';
import { classifyMove, computeGameSummary, pickShownEval } from './lib/eval';
import {
  addLineToTree,
  addOrGetChildMove,
  buildTreeFromPlies,
  computeCapturedMaterial,
  deleteVariationBranch,
  getNextNodeId,
  getPrevNodeId,
  mainlineIdForPly,
} from './lib/tree';
import { StockfishEngine } from './lib/stockfish';
import { buildShareUrl, parseShareUrl } from './lib/share';
import { playChessSound, preloadSoundSet } from './lib/sound';
import { t } from './i18n';
import { ChessBoard, type BoardArrow } from './components/ChessBoard';
import { EvalBar } from './components/EvalBar';
import { gameResultAt } from './lib/result';
import type { LinePreview } from './components/CandidateLines';
import { CapturedStrip } from './components/CapturedStrip';
import { GameSidebar } from './components/GameSidebar';
import { ReviewPanel, type RetryState } from './components/ReviewPanel';
import { SettingsModal } from './components/SettingsModal';
import { PhoneReview } from './components/PhoneReview';
import { PositionSetup, type SetupRequest } from './components/PositionSetup';
import { positionToGame } from './lib/position';
import { warmUpScanner } from './lib/scan';
import { useBackClose } from './lib/useBackClose';

/** Portrait phones get the one-screen review; wider screens keep the two-column workspace. */
const PHONE_QUERY = '(max-width: 540px)';
/** Whole-game results reach the screen in batches this far apart. */
const REVIEW_FLUSH_MS = 120;

function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const onChange = () => setIsPhone(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isPhone;
}

const BAD_CLASSES: ReadonlySet<string> = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);

/** Where the game continues after the end of a what-if line: the game move it branched from. */
function mainlineResumeId(tree: MoveTree, nodeId: string): string | null {
  let cur: MoveNode | undefined = tree.nodes[nodeId];
  if (!cur || cur.isMainline) return null;
  while (cur && !cur.isMainline && cur.parentId) cur = tree.nodes[cur.parentId];
  if (!cur || !cur.isMainline) return null;
  return cur.children.find((cid) => tree.nodes[cid]?.isMainline) ?? null;
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const { locale } = settings;

  // Sidebar / Chess.com state
  const [usernameInput, setUsernameInput] = useState(settings.lastUsername);
  const [activeUsername, setActiveUsername] = useState('');
  const [archives, setArchives] = useState<string[]>([]);
  const [archiveIdx, setArchiveIdx] = useState(0);
  const [games, setGames] = useState<ChessComGameItem[]>([]);
  const [loadingGames, setLoadingGames] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  // Active game & tree state
  const [game, setGame] = useState<ParsedGame | null>(null);
  const [tree, setTree] = useState<MoveTree | null>(null);
  const [currentNodeId, setCurrentNodeId] = useState<string>('m-0');
  const [orientation, setOrientation] = useState<'w' | 'b'>('w');

  // Analysis state keyed by nodeId (supports both mainline & variation branches!)
  const [engineStatus, setEngineStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [analyzing, setAnalyzing] = useState(false);
  const [evaluatingVariation, setEvaluatingVariation] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [nodeEvals, setNodeEvals] = useState<Record<string, PositionEval>>({});
  const [nodeAnalyses, setNodeAnalyses] = useState<Record<string, MoveAnalysis>>({});
  const nodeAnalysesRef = useRef(nodeAnalyses);
  nodeAnalysesRef.current = nodeAnalyses;
  const [liveEval, setLiveEval] = useState<PositionEval | null>(null);
  // The live search of the viewed position has run to its end (time limit reached).
  const [liveDone, setLiveDone] = useState(false);

  // Interactive coaching & playback state
  const [retryState, setRetryState] = useState<RetryState | null>(null);
  const [autoplay, setAutoplay] = useState(false);

  // UI state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'engine' | 'board'>('engine');
  const [mobileView, setMobileView] = useState<'games' | 'board'>('board');
  const isPhone = useIsPhone();
  // Phone only: engine candidate lines are shown (and computed) on request.
  const [phoneLinesOpen, setPhoneLinesOpen] = useState(false);
  // Phone only: is a sheet or menu of the review screen open, and a tick that tells it to close.
  const [phoneOverlayOpen, setPhoneOverlayOpen] = useState(false);
  const [phoneCloseTick, setPhoneCloseTick] = useState(0);
  const [linePreview, setLinePreview] = useState<LinePreview | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /** The picture-reader / position editor window; null when closed. */
  const [setupRequest, setSetupRequest] = useState<SetupRequest | null>(null);
  const [dropActive, setDropActive] = useState(false);

  // Refs
  const engineRef = useRef<StockfishEngine | null>(null);
  const reviewAbortRef = useRef<AbortController | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);
  const varAbortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const nodeEvalsRef = useRef(nodeEvals);
  nodeEvalsRef.current = nodeEvals;
  // FEN that liveEval was computed for, so a stale result is never shown for another position.
  const liveFenRef = useRef<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  // Recorded sound sets are fetched on the first touch or key press, so the first move already has its sound.
  useEffect(() => {
    if (!settings.soundEnabled || settings.soundSet === 'classic') return;
    const warm = () => preloadSoundSet(settings.soundSet);
    window.addEventListener('pointerdown', warm, { once: true, capture: true });
    window.addEventListener('keydown', warm, { once: true, capture: true });
    return () => {
      window.removeEventListener('pointerdown', warm, { capture: true });
      window.removeEventListener('keydown', warm, { capture: true });
    };
  }, [settings.soundEnabled, settings.soundSet]);

  const playNodeSound = useCallback(
    (node: MoveNode | undefined) => {
      if (!node || node.ply === 0) return;
      if (node.isCheckmate || node.isDraw) {
        playChessSound('gameover', settings.soundEnabled, settings.soundSet);
      } else if (node.inCheck) {
        playChessSound('check', settings.soundEnabled, settings.soundSet);
      } else if (node.isCastle) {
        playChessSound('castle', settings.soundEnabled, settings.soundSet);
      } else if (node.isCapture) {
        playChessSound('capture', settings.soundEnabled, settings.soundSet);
      } else {
        playChessSound('move', settings.soundEnabled, settings.soundSet);
      }
    },
    [settings.soundEnabled, settings.soundSet]
  );

  // Init Stockfish WASM worker on mount
  useEffect(() => {
    const engine = new StockfishEngine();
    engineRef.current = engine;
    engine
      .init()
      .then(() => setEngineStatus('ready'))
      .catch(() => setEngineStatus('error'));

    return () => {
      reviewAbortRef.current?.abort();
      liveAbortRef.current?.abort();
      varAbortRef.current?.abort();
      engine.terminate();
    };
  }, []);

  const stopReview = useCallback(() => {
    reviewAbortRef.current?.abort();
    reviewAbortRef.current = null;
    setAnalyzing(false);
  }, []);

  const startReviewForGame = useCallback(async (targetGame: ParsedGame, depth: number) => {
    const engine = engineRef.current;
    if (!engine) return;

    liveAbortRef.current?.abort();
    varAbortRef.current?.abort();
    reviewAbortRef.current?.abort();

    const controller = new AbortController();
    reviewAbortRef.current = controller;

    setAnalyzing(true);
    setLiveEval(null);
    setProgress({ current: 0, total: Math.max(0, targetGame.plies.length - 1) });

    // Results arrive many times a second (several engines work at once). Put them on screen in
    // small batches, so drawing does not hold the analysis back on a slow phone.
    let evalBatch: Record<string, PositionEval> = {};
    let analysisBatch: Record<string, MoveAnalysis> = {};
    let progressBatch: { current: number; total: number } | null = null;
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      // A stopped or replaced review must not write into the game that is open now.
      if (reviewAbortRef.current !== controller) return;
      const evals = evalBatch;
      const analyses = analysisBatch;
      const prog = progressBatch;
      evalBatch = {};
      analysisBatch = {};
      progressBatch = null;
      if (Object.keys(evals).length) setNodeEvals((prev) => ({ ...prev, ...evals }));
      if (Object.keys(analyses).length) setNodeAnalyses((prev) => ({ ...prev, ...analyses }));
      if (prog) setProgress(prog);
    };
    const flushSoon = () => {
      if (flushTimer === null) flushTimer = setTimeout(flush, REVIEW_FLUSH_MS);
    };

    try {
      await engine.analyzeGame({
        plies: targetGame.plies,
        depth,
        signal: controller.signal,
        onPositionEval: (ply, posEval) => {
          evalBatch[mainlineIdForPly(ply)] = posEval;
          flushSoon();
        },
        onMoveAnalyzed: (analysis) => {
          const id = mainlineIdForPly(analysis.ply);
          analysisBatch[id] = { ...analysis, nodeId: id };
          flushSoon();
        },
        onProgress: (current, total) => {
          progressBatch = { current, total };
          flushSoon();
        },
      });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        setEngineStatus('error');
      }
    } finally {
      flush();
      if (reviewAbortRef.current === controller) {
        reviewAbortRef.current = null;
        setAnalyzing(false);
      }
    }
  }, []);

  const openParsedGame = useCallback(
    (parsed: ParsedGame, preferredUser?: string, autoStart?: boolean) => {
      stopReview();
      liveAbortRef.current?.abort();
      varAbortRef.current?.abort();

      const builtTree = buildTreeFromPlies(parsed.plies);
      setGame(parsed);
      setTree(builtTree);
      setCurrentNodeId(builtTree.rootId);
      setNodeEvals({});
      setNodeAnalyses({});
      setLiveEval(null);
      setRetryState(null);
      setAutoplay(false);

      if (preferredUser) {
        const lower = preferredUser.toLowerCase();
        if (parsed.black.toLowerCase() === lower && parsed.white.toLowerCase() !== lower) {
          setOrientation('b');
        } else {
          setOrientation('w');
        }
      } else {
        setOrientation('w');
      }

      setDrawerOpen(false);
      setMobileView('board');

      const shouldAnalyze = autoStart ?? settings.autoAnalyze;
      if (shouldAnalyze && engineStatus !== 'error') {
        void startReviewForGame(parsed, settings.analysisDepth);
      }
    },
    [stopReview, settings.autoAnalyze, settings.analysisDepth, engineStatus, startReviewForGame]
  );

  const selectChessComGame = useCallback(
    (item: ChessComGameItem, userForOrientation?: string) => {
      try {
        const parsed = parsePgnToGame(item.pgn, {
          id: item.id,
          source: 'chesscom',
          url: item.url,
          timeClass: item.timeClass,
        });
        openParsedGame(parsed, userForOrientation ?? activeUsername);
      } catch {
        showToast(t(locale, 'pgnInvalid'));
      }
    },
    [activeUsername, locale, openParsedGame, showToast]
  );

  const searchUser = useCallback(
    async (username: string, autoSelectGameId?: string) => {
      const clean = username.trim();
      if (!clean) return;
      setLoadingGames(true);
      setApiError(null);
      setActiveUsername(clean);

      try {
        const archiveUrls = await fetchUserArchives(clean);
        setArchives(archiveUrls);

        let collected: ChessComGameItem[] = [];
        let loadedIdx = 0;

        for (let i = 0; i < Math.min(archiveUrls.length, 2); i++) {
          const monthGames = await fetchArchiveGames(archiveUrls[i]);
          collected = [...collected, ...monthGames];
          loadedIdx = i + 1;
          if (
            collected.length >= 15 &&
            (!autoSelectGameId || collected.some((g) => g.id === autoSelectGameId))
          ) {
            break;
          }
        }

        if (autoSelectGameId && !collected.some((g) => g.id === autoSelectGameId)) {
          while (loadedIdx < Math.min(archiveUrls.length, 6)) {
            const monthGames = await fetchArchiveGames(archiveUrls[loadedIdx]);
            collected = [...collected, ...monthGames];
            loadedIdx++;
            if (collected.some((g) => g.id === autoSelectGameId)) break;
          }
        }

        setGames(collected);
        setArchiveIdx(loadedIdx);

        setSettings((prev) => {
          const updated: AppSettings = {
            ...prev,
            lastUsername: clean,
            recentUsers: addRecentUser(prev.recentUsers, clean),
          };
          saveSettings(updated);
          return updated;
        });

        if (autoSelectGameId) {
          const matched = collected.find((g) => g.id === autoSelectGameId);
          if (matched) {
            selectChessComGame(matched, clean);
          }
        } else if (collected.length > 0 && !game) {
          selectChessComGame(collected[0], clean);
        }
      } catch (err) {
        setGames([]);
        setArchives([]);
        setArchiveIdx(0);
        if (err instanceof ChessComApiError) {
          if (err.code === 'NOT_FOUND') setApiError(t(locale, 'errUserNotFound'));
          else if (err.code === 'NO_ARCHIVES') setApiError(t(locale, 'errNoArchives'));
          else setApiError(t(locale, 'errNetwork'));
        } else {
          setApiError(t(locale, 'errNetwork'));
        }
      } finally {
        setLoadingGames(false);
      }
    },
    [game, locale, selectChessComGame]
  );

  const loadMoreArchives = useCallback(async () => {
    if (loadingMore || archiveIdx >= archives.length) return;
    setLoadingMore(true);
    try {
      const more = await fetchArchiveGames(archives[archiveIdx]);
      setGames((prev) => {
        const seen = new Set(prev.map((g) => g.id));
        const next = more.filter((g) => !seen.has(g.id));
        return [...prev, ...next];
      });
      setArchiveIdx((i) => i + 1);
    } catch {
      showToast(t(locale, 'errNetwork'));
    } finally {
      setLoadingMore(false);
    }
  }, [archiveIdx, archives, loadingMore, locale, showToast]);

  const loadSampleGame = useCallback(() => {
    const parsed = parsePgnToGame(SAMPLE_OPERA_PGN, {
      id: 'sample-opera-1858',
      source: 'sample',
    });
    openParsedGame(parsed, undefined, true);
  }, [openParsedGame]);

  const handleLoadPgn = useCallback(
    (pgnText: string): string | null => {
      try {
        const parsed = parsePgnToGame(pgnText, { source: 'pgn' });
        openParsedGame(parsed, undefined, true);
        return null;
      } catch {
        return t(locale, 'pgnInvalid');
      }
    },
    [locale, openParsedGame]
  );

  const drawerOpenRef = useRef(false);
  drawerOpenRef.current = drawerOpen;

  // On phones the games drawer owns a history entry, and closing it steps the history back. That
  // step arrives a moment later; if the editor were already open it would read it as "back" and
  // close at once. So when the drawer is open, close it first and open the editor after the step.
  const showSetup = useCallback((req: SetupRequest) => {
    if (!drawerOpenRef.current) {
      setSetupRequest(req);
      return;
    }
    setDrawerOpen(false);
    if (!window.matchMedia(PHONE_QUERY).matches) {
      setSetupRequest(req);
      return;
    }
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      window.removeEventListener('popstate', go);
      setSetupRequest(req);
    };
    window.addEventListener('popstate', go);
    window.setTimeout(go, 400);
  }, []);

  const openImageSetup = useCallback(
    (blob: Blob) => showSetup({ kind: 'image', blob, key: Date.now() }),
    [showSetup]
  );

  const openManualSetup = useCallback(
    (fen?: string) =>
      showSetup({
        kind: 'manual',
        fen: fen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        key: Date.now(),
      }),
    [showSetup]
  );

  const handleAnalyzePosition = useCallback(
    (fen: string) => {
      try {
        const parsed = positionToGame(fen, {
          white: t(locale, 'white'),
          black: t(locale, 'black'),
        });
        setSetupRequest(null);
        openParsedGame(parsed, undefined, false);
      } catch {
        showToast(t(locale, 'pgnInvalid'));
      }
    },
    [locale, openParsedGame, showToast]
  );

  // A picture pasted (Ctrl+V) or dropped anywhere on the page goes straight to the board reader.
  useEffect(() => {
    const firstImage = (files: FileList | DataTransferItemList | undefined | null): File | null => {
      if (!files) return null;
      for (let i = 0; i < files.length; i++) {
        const item = files[i] as File | DataTransferItem;
        if ('getAsFile' in item) {
          if (item.kind === 'file' && item.type.startsWith('image/')) return item.getAsFile();
        } else if (item.type.startsWith('image/')) {
          return item;
        }
      }
      return null;
    };
    const hasImageDrag = (e: DragEvent) =>
      Array.from(e.dataTransfer?.items ?? []).some(
        (it) => it.kind === 'file' && it.type.startsWith('image/')
      );

    const onPaste = (e: ClipboardEvent) => {
      const file = firstImage(e.clipboardData?.items);
      if (!file) return;
      e.preventDefault();
      openImageSetup(file);
    };
    let dragDepth = 0;
    const onDragEnter = (e: DragEvent) => {
      if (!hasImageDrag(e)) return;
      dragDepth++;
      setDropActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasImageDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDropActive(false);
    };
    const onDrop = (e: DragEvent) => {
      dragDepth = 0;
      setDropActive(false);
      const file = firstImage(e.dataTransfer?.files);
      if (!file) return;
      e.preventDefault();
      openImageSetup(file);
    };
    const onPicked = (e: Event) => {
      const file = (e as CustomEvent<File>).detail;
      if (file) openImageSetup(file);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('movelens:image', onPicked);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('movelens:image', onPicked);
    };
  }, [openImageSetup]);

  // Initial bootstrap
  const bootedRef = useRef(false);
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;

    const shared = parseShareUrl(window.location.href);
    if (shared.pgn) {
      try {
        const parsed = parsePgnToGame(shared.pgn, { source: 'pgn' });
        openParsedGame(parsed, undefined, true);
        return;
      } catch {
        // fallback
      }
    }
    if (shared.user) {
      setUsernameInput(shared.user);
      void searchUser(shared.user, shared.gameId);
      return;
    }
    if (settings.lastUsername) {
      void searchUser(settings.lastUsername);
    } else {
      const sample = parsePgnToGame(SAMPLE_OPERA_PGN, {
        id: 'sample-opera-1858',
        source: 'sample',
      });
      const built = buildTreeFromPlies(sample.plies);
      setGame(sample);
      setTree(built);
      setCurrentNodeId(built.rootId);
    }
  }, [openParsedGame, searchUser, settings.lastUsername]);

  // Phone: a failed game search has nowhere to show on the review screen, so open the game list.
  useEffect(() => {
    if (isPhone && apiError && !game) setDrawerOpen(true);
  }, [apiError, game, isPhone]);

  const currentNode = tree?.nodes[currentNodeId] ?? null;
  // Last game (mainline) move the board was on, so a what-if line knows where to return to.
  const mainlineAnchorRef = useRef<string | null>(null);
  if (currentNode?.isMainline && !retryState) mainlineAnchorRef.current = currentNode.id;
  const activeFen =
    currentNode?.fen ?? 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const lastFrom = currentNode?.from ?? null;
  const lastTo = currentNode?.to ?? null;
  const activeLastMove = useMemo(
    () => (lastFrom && lastTo ? { from: lastFrom, to: lastTo } : null),
    [lastFrom, lastTo]
  );

  /**
   * Immediately evaluate a newly played variation move so it gets its own badge,
   * score, tactical explanation, and opponent-reply best arrow within ~0.5s!
   */
  const evaluateVariationNode = useCallback(
    async (parentNode: MoveNode, newNode: MoveNode) => {
      const engine = engineRef.current;
      if (!engine || engineStatus !== 'ready' || analyzing) return;

      liveAbortRef.current?.abort();
      varAbortRef.current?.abort();
      const ctrl = new AbortController();
      varAbortRef.current = ctrl;
      setEvaluatingVariation(true);

      try {
        let evalBefore = nodeEvalsRef.current[parentNode.id];
        if (!evalBefore) {
          evalBefore = await engine.evaluateFen({
            fen: parentNode.fen,
            depth: Math.min(12, settings.analysisDepth),
            multiPv: 1,
            signal: ctrl.signal,
          });
          setNodeEvals((prev) => ({ ...prev, [parentNode.id]: evalBefore }));
        }

        let evalAfter: PositionEval;
        if (newNode.isCheckmate) {
          evalAfter = {
            depth: 12,
            score: { cp: null, mate: newNode.color === 'w' ? 1 : -1 },
            bestMove: null,
            bestMoveSan: null,
            pv: [],
            pvSan: [],
            lines: [],
          };
        } else if (newNode.isDraw) {
          evalAfter = {
            depth: 12,
            score: { cp: 0, mate: null },
            bestMove: null,
            bestMoveSan: null,
            pv: [],
            pvSan: [],
            lines: [],
          };
        } else {
          evalAfter = await engine.evaluateFen({
            fen: newNode.fen,
            depth: Math.min(13, Math.max(11, settings.analysisDepth)),
            multiPv: settings.multiPv,
            signal: ctrl.signal,
            onUpdate: (ev) => {
              if (!ctrl.signal.aborted) {
                liveFenRef.current = newNode.fen;
                setLiveEval(ev);
              }
            },
          });
        }

        if (ctrl.signal.aborted) return;

        setNodeEvals((prev) => ({ ...prev, [newNode.id]: evalAfter }));
        liveFenRef.current = newNode.fen;
        setLiveEval(evalAfter);

        if (newNode.uci && newNode.color) {
          const analysis = classifyMove({
            ply: newNode.ply,
            moverColor: newNode.color,
            playedUci: newNode.uci,
            evalBefore,
            evalAfter,
            isCheckmateAfter: newNode.isCheckmate,
            fenBefore: parentNode.fen,
            prevAnalysis: nodeAnalysesRef.current[parentNode.id] ?? null,
            prevUci: parentNode.uci ?? null,
          });
          setNodeAnalyses((prev) => ({
            ...prev,
            [newNode.id]: { ...analysis, nodeId: newNode.id },
          }));
        }
      } catch {
        // ignore aborts
      } finally {
        if (varAbortRef.current === ctrl) {
          varAbortRef.current = null;
          setEvaluatingVariation(false);
        }
      }
    },
    [analyzing, engineStatus, settings.analysisDepth, settings.multiPv]
  );

  // On phones the engine does not re-run on every step: the stored review result is shown, and a
  // live search only starts when the candidate lines are open or the position has no result yet.
  // A hover preview belongs to the position it was started from.
  useEffect(() => {
    setLinePreview(null);
  }, [currentNodeId]);

  const hasStoredEval = Boolean(nodeEvals[currentNodeId]);
  const wantLive = !isPhone || phoneLinesOpen || !hasStoredEval;

  // Live MultiPV analysis for the currently viewed position when idle
  useEffect(() => {
    if (analyzing || evaluatingVariation || engineStatus !== 'ready' || !tree || retryState) return;
    if (!wantLive) {
      setLiveEval(null);
      return;
    }
    const chess = new Chess();
    try {
      chess.load(activeFen);
      if (chess.isGameOver()) {
        setLiveEval(null);
        return;
      }
    } catch {
      return;
    }

    const timer = window.setTimeout(() => {
      liveAbortRef.current?.abort();
      const ctrl = new AbortController();
      liveAbortRef.current = ctrl;

      engineRef.current
        ?.evaluateFen({
          fen: activeFen,
          infinite: settings.liveMaxTimeSec === 0,
          movetimeMs: settings.liveMaxTimeSec > 0 ? settings.liveMaxTimeSec * 1000 : undefined,
          multiPv: settings.multiPv,
          signal: ctrl.signal,
          onUpdate: (ev) => {
            liveFenRef.current = activeFen;
            setLiveDone(false);
            setLiveEval(ev);
          },
        })
        .then((finalEv) => {
          if (!ctrl.signal.aborted) {
            liveFenRef.current = activeFen;
            setLiveDone(true);
            setLiveEval(finalEv);
            setNodeEvals((prev) => (prev[currentNodeId] ? prev : { ...prev, [currentNodeId]: finalEv }));
          }
        })
        .catch(() => {});
    }, 150);

    return () => {
      window.clearTimeout(timer);
      liveAbortRef.current?.abort();
    };
  }, [
    activeFen,
    analyzing,
    evaluatingVariation,
    engineStatus,
    tree,
    currentNodeId,
    retryState,
    settings.liveMaxTimeSec,
    settings.multiPv,
    wantLive,
  ]);

  // Navigation helpers
  const selectNode = useCallback(
    (nodeId: string, silent = false) => {
      if (!tree || !tree.nodes[nodeId]) return;
      setRetryState(null);
      setCurrentNodeId(nodeId);
      if (!silent) playNodeSound(tree.nodes[nodeId]);
    },
    [playNodeSound, tree]
  );

  const handlePrev = useCallback(() => {
    if (!tree) return;
    setAutoplay(false);
    const prevId = getPrevNodeId(tree, currentNodeId);
    if (prevId) selectNode(prevId);
  }, [currentNodeId, selectNode, tree]);

  const handleNext = useCallback(() => {
    if (!tree) return;
    const nextId = getNextNodeId(tree, currentNodeId);
    if (nextId) {
      selectNode(nextId);
    } else {
      setAutoplay(false);
    }
  }, [currentNodeId, selectNode, tree]);

  // Phone bottom bar: "next" always has somewhere to go, so the thumb never has to move.
  // The engine lines, once opened, stay open while stepping: they are a way of reviewing,
  // not a one-off peek. Only the "explain" button (or autoplay) puts the explanation back.
  const handlePhoneNext = useCallback(() => {
    if (!tree) return;
    if (retryState) {
      selectNode(getNextNodeId(tree, retryState.origNodeId) ?? retryState.origNodeId);
      return;
    }
    const nextId = getNextNodeId(tree, currentNodeId) ?? mainlineResumeId(tree, currentNodeId);
    if (nextId) selectNode(nextId);
    else setAutoplay(false);
  }, [currentNodeId, retryState, selectNode, tree]);

  const handleQuitRetry = useCallback(() => {
    if (!retryState) return;
    const backTo = retryState.origNodeId;
    setRetryState(null);
    if (tree?.nodes[backTo]) setCurrentNodeId(backTo);
  }, [retryState, tree]);

  const handlePhonePrev = useCallback(() => {
    if (retryState) handleQuitRetry();
    else handlePrev();
  }, [handlePrev, handleQuitRetry, retryState]);

  const handlePhoneSelectNode = useCallback(
    (nodeId: string) => {
      selectNode(nodeId);
    },
    [selectNode]
  );

  const handleFirst = useCallback(() => {
    if (!tree) return;
    setAutoplay(false);
    selectNode(tree.rootId, true);
  }, [selectNode, tree]);

  const handleLast = useCallback(() => {
    if (!tree) return;
    setAutoplay(false);
    // Jump to end of current line
    let cur = currentNodeId;
    while (true) {
      const nxt = getNextNodeId(tree, cur);
      if (!nxt) break;
      cur = nxt;
    }
    selectNode(cur);
  }, [currentNodeId, selectNode, tree]);

  const handleSelectMainlinePly = useCallback(
    (ply: number) => {
      if (!tree) return;
      setAutoplay(false);
      const id = mainlineIdForPly(Math.max(0, Math.min(tree.mainlineIds.length - 1, ply)));
      selectNode(id);
    },
    [selectNode, tree]
  );

  const handleBackToMainline = useCallback(() => {
    if (!tree) return;
    setAutoplay(false);
    let cur: MoveNode | undefined = tree.nodes[currentNodeId];
    while (cur && !cur.isMainline && cur.parentId) {
      cur = tree.nodes[cur.parentId];
    }
    if (cur) selectNode(cur.id, true);
  }, [currentNodeId, selectNode, tree]);

  const handleJumpNextError = useCallback((): 'moved' | 'wrapped' | 'none' => {
    if (!tree) return 'none';
    setAutoplay(false);
    const curNode = tree.nodes[currentNodeId];
    let curPly = curNode?.ply ?? 0;
    if (curNode && !curNode.isMainline) {
      let anc: MoveNode | undefined = curNode;
      while (anc && !anc.isMainline && anc.parentId) anc = tree.nodes[anc.parentId];
      curPly = anc?.ply ?? 0;
    }
    const isErr = (id: string) => {
      const cls = nodeAnalyses[id]?.classification;
      return cls === 'blunder' || cls === 'mistake' || cls === 'inaccuracy' || cls === 'miss';
    };
    for (let i = curPly + 1; i < tree.mainlineIds.length; i++) {
      if (isErr(tree.mainlineIds[i])) {
        selectNode(tree.mainlineIds[i]);
        return 'moved';
      }
    }
    for (let i = 1; i <= curPly; i++) {
      if (isErr(tree.mainlineIds[i])) {
        const same = tree.mainlineIds[i] === currentNodeId;
        selectNode(tree.mainlineIds[i]);
        return same ? 'none' : 'wrapped';
      }
    }
    return 'none';
  }, [currentNodeId, nodeAnalyses, selectNode, tree]);

  // Phone: leaving a what-if line returns to the game move the user was on before entering it
  // (the reviewed move after "show best", the branch point after a free what-if).
  const handlePhoneBackToMainline = useCallback(() => {
    if (!tree) return;
    const anchor = mainlineAnchorRef.current;
    if (anchor && tree.nodes[anchor]?.isMainline) {
      setAutoplay(false);
      selectNode(anchor, true);
    } else {
      handleBackToMainline();
    }
  }, [handleBackToMainline, selectNode, tree]);

  const handlePhoneJumpNextError = useCallback(() => {
    const outcome = handleJumpNextError();
    if (outcome === 'wrapped') showToast(t(locale, 'phErrorWrapped'));
    else if (outcome === 'none') showToast(t(locale, 'phErrorNone'));
  }, [handleJumpNextError, locale, showToast]);

  // Phone: the back button closes whatever panel is open instead of leaving the app.
  useBackClose(isPhone && (drawerOpen || settingsOpen || phoneOverlayOpen), () => {
    setDrawerOpen(false);
    setSettingsOpen(false);
    setPhoneCloseTick((n) => n + 1);
  });

  // Autoplay interval
  useEffect(() => {
    if (!autoplay || !tree) return;
    const timer = window.setInterval(() => {
      const nxt = getNextNodeId(tree, currentNodeId);
      if (!nxt) {
        setAutoplay(false);
        return;
      }
      selectNode(nxt);
    }, 950);
    return () => window.clearInterval(timer);
  }, [autoplay, currentNodeId, selectNode, tree]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        if (settingsOpen) setSettingsOpen(false);
        else if (drawerOpen) setDrawerOpen(false);
        else if (retryState) setRetryState(null);
        return;
      }
      if (settingsOpen || drawerOpen) return;
      if (!tree) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowUp' || e.key === 'Home') {
        e.preventDefault();
        handleFirst();
      } else if (e.key === 'ArrowDown' || e.key === 'End') {
        e.preventDefault();
        handleLast();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setOrientation((o) => (o === 'w' ? 'b' : 'w'));
      } else if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        setDrawerOpen((o) => !o);
      } else if (e.key === ' ') {
        e.preventDefault();
        setAutoplay((a) => !a);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen, handleFirst, handleLast, handleNext, handlePrev, retryState, settingsOpen, tree]);

  // User moves a piece on the board -> creates/navigates variation branch OR evaluates Retry!
  const handleUserMove = useCallback(
    (from: string, to: string, promotion?: string): boolean => {
      if (!tree || !currentNode) return false;
      setAutoplay(false);
      const uci = `${from}${to}${promotion ?? ''}`;

      // Retry quiz mode!
      if (retryState && currentNodeId === retryState.parentId) {
        const chess = new Chess(currentNode.fen);
        let mv;
        try {
          mv = chess.move({ from, to, promotion: promotion ?? 'q' });
        } catch {
          return false;
        }
        if (!mv) return false;
        const playedUci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
        const origNode = tree.nodes[retryState.origNodeId];

        // If user played the exact engine best move -> instant success!
        if (playedUci.toLowerCase() === retryState.bestUci.toLowerCase()) {
          playChessSound('correct', settings.soundEnabled, settings.soundSet);
          const added = addOrGetChildMove(tree, currentNode.id, playedUci, 'user');
          if (added) {
            setTree(added.tree);
            setCurrentNodeId(added.nodeId);
            const newNode = added.tree.nodes[added.nodeId];
            setRetryState({ ...retryState, status: 'correct', triedSan: mv.san });
            if (added.created) void evaluateVariationNode(currentNode, newNode);
          }
          return true;
        }

        // If user repeated the same blunder/mistake -> instant wrong!
        if (origNode?.uci?.toLowerCase() === playedUci.toLowerCase()) {
          playChessSound('wrong', settings.soundEnabled, settings.soundSet);
          setRetryState({ ...retryState, status: 'wrong', triedSan: mv.san });
          return false;
        }

        // Otherwise evaluate quickly with Stockfish to check if it's also a strong alternative!
        const parentEval = nodeEvalsRef.current[currentNode.id];
        if (engineRef.current && engineStatus === 'ready' && parentEval && !analyzing) {
          const nextFen = chess.fen();
          void engineRef.current
            .evaluateFen({ fen: nextFen, depth: 11, multiPv: 1 })
            .then((evAfter) => {
              const check = classifyMove({
                ply: currentNode.ply + 1,
                moverColor: mv.color,
                playedUci,
                evalBefore: parentEval,
                evalAfter: evAfter,
                isCheckmateAfter: chess.isCheckmate(),
                fenBefore: currentNode.fen,
                prevUci: currentNode.uci ?? null,
              });
              if (
                check.classification === 'best' ||
                check.classification === 'excellent' ||
                check.classification === 'great' ||
                check.classification === 'brilliant'
              ) {
                playChessSound('correct', settings.soundEnabled, settings.soundSet);
                const added = addOrGetChildMove(tree, currentNode.id, playedUci, 'user');
                if (added) {
                  setTree(added.tree);
                  setCurrentNodeId(added.nodeId);
                  setNodeEvals((prev) => ({ ...prev, [added.nodeId]: evAfter }));
                  setNodeAnalyses((prev) => ({
                    ...prev,
                    [added.nodeId]: { ...check, nodeId: added.nodeId },
                  }));
                  setRetryState({ ...retryState, status: 'correct', triedSan: mv.san });
                }
              } else {
                playChessSound('wrong', settings.soundEnabled, settings.soundSet);
                setRetryState({ ...retryState, status: 'wrong', triedSan: mv.san });
              }
            })
            .catch(() => {});
          return false;
        }

        playChessSound('wrong', settings.soundEnabled, settings.soundSet);
        setRetryState({ ...retryState, status: 'wrong', triedSan: mv.san });
        return false;
      }

      // Standard What-if variation branching!
      const res = addOrGetChildMove(tree, currentNode.id, uci, 'user');
      if (!res) return false;

      const newNode = res.tree.nodes[res.nodeId];
      setTree(res.tree);
      setCurrentNodeId(res.nodeId);
      setRetryState(null);
      playNodeSound(newNode);

      // Immediately run Stockfish classification for this new variation move!
      if (res.created || !nodeAnalyses[res.nodeId]) {
        void evaluateVariationNode(currentNode, newNode);
      }
      return true;
    },
    [
      analyzing,
      currentNode,
      currentNodeId,
      engineStatus,
      evaluateVariationNode,
      nodeAnalyses,
      playNodeSound,
      retryState,
      settings.soundEnabled,
      settings.soundSet,
      tree,
    ]
  );

  // "Show Best Line": create a multi-move variation branch from parent using the engine PV!
  const handleShowBestLine = useCallback(() => {
    if (!tree || !currentNode || !currentNode.parentId) return;
    const analysis = nodeAnalyses[currentNode.id];
    if (!analysis || !analysis.bestMoveUci) return;

    setAutoplay(false);
    setRetryState(null);

    const pvMoves =
      analysis.evalBefore.pv.length > 0
        ? analysis.evalBefore.pv.slice(0, 5)
        : [analysis.bestMoveUci];

    const res = addLineToTree(tree, currentNode.parentId, pvMoves, 'engine');
    if (!res.firstNodeId) return;

    const firstNode = res.tree.nodes[res.firstNodeId];
    setTree(res.tree);
    setCurrentNodeId(res.firstNodeId);
    playNodeSound(firstNode);

    // Mark the first move of the best line immediately as "best"
    if (firstNode) {
      const parentNode = res.tree.nodes[currentNode.parentId];
      if (parentNode && !nodeAnalyses[firstNode.id]) {
        void evaluateVariationNode(parentNode, firstNode);
      }
    }
  }, [currentNode, evaluateVariationNode, nodeAnalyses, playNodeSound, tree]);

  // "Retry": step back to parent position and prompt user to find a stronger move
  const handleStartRetry = useCallback(() => {
    if (!tree || !currentNode || !currentNode.parentId) return;
    const analysis = nodeAnalyses[currentNode.id];
    if (!analysis?.bestMoveUci) return;

    setAutoplay(false);
    setCurrentNodeId(currentNode.parentId);
    setRetryState({
      parentId: currentNode.parentId,
      origNodeId: currentNode.id,
      bestUci: analysis.bestMoveUci,
      status: 'prompt',
    });
  }, [currentNode, nodeAnalyses, tree]);

  const handlePlayEngineMove = useCallback(
    (uci: string) => {
      if (uci.length < 4) return;
      handleUserMove(uci.slice(0, 2), uci.slice(2, 4), uci.length >= 5 ? uci[4] : undefined);
    },
    [handleUserMove]
  );

  // Play an engine line up to the move that was clicked, as a what-if branch.
  const handlePlayLine = useCallback(
    (ucis: string[]) => {
      if (ucis.length === 0) return;
      setLinePreview(null);
      if (ucis.length === 1) {
        handlePlayEngineMove(ucis[0]);
        return;
      }
      if (!tree || !currentNode) return;
      setAutoplay(false);
      setRetryState(null);
      const res = addLineToTree(tree, currentNode.id, ucis, 'engine');
      if (!res.lastNodeId) return;
      const last = res.tree.nodes[res.lastNodeId];
      setTree(res.tree);
      setCurrentNodeId(res.lastNodeId);
      playNodeSound(last);
      const parent = last?.parentId ? res.tree.nodes[last.parentId] : null;
      if (last && parent && !nodeAnalyses[last.id]) void evaluateVariationNode(parent, last);
    },
    [currentNode, evaluateVariationNode, handlePlayEngineMove, nodeAnalyses, playNodeSound, tree]
  );

  const handleDeleteVariation = useCallback(
    (varRootId: string) => {
      if (!tree) return;
      const res = deleteVariationBranch(tree, varRootId);
      setTree(res.tree);
      if (!res.tree.nodes[currentNodeId]) {
        setCurrentNodeId(res.fallbackNodeId);
      }
    },
    [currentNodeId, tree]
  );

  // Share & Copy PGN
  const handleShare = useCallback(async () => {
    if (!game) return;
    const shareUrl =
      game.source === 'chesscom' && activeUsername
        ? buildShareUrl(window.location.href, { user: activeUsername, gameId: game.id })
        : buildShareUrl(window.location.href, { pgn: game.pgn });

    if (!shareUrl) {
      showToast(t(locale, 'shareTooLong'));
      return;
    }

    const title = `${game.white} vs ${game.black} — MoveLens`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url: shareUrl });
        return;
      } catch {
        // fallback to clipboard
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast(t(locale, 'shareCopied'));
    } catch {
      showToast(t(locale, 'shareFailed'));
    }
  }, [activeUsername, game, locale, showToast]);

  const handleCopyPgn = useCallback(async () => {
    if (!game) return;
    try {
      await navigator.clipboard.writeText(game.pgn);
      showToast(t(locale, 'pgnCopied'));
    } catch {
      showToast(t(locale, 'shareFailed'));
    }
  }, [game, locale, showToast]);

  // Summary for mainline
  const summary = useMemo(() => {
    if (!game || !tree) return null;
    const byPly: Record<number, MoveAnalysis> = {};
    for (const id of tree.mainlineIds) {
      const n = tree.nodes[id];
      const an = nodeAnalyses[id];
      if (n && an) byPly[n.ply] = an;
    }
    return computeGameSummary(game.plies, byPly);
  }, [game, nodeAnalyses, tree]);

  // The one engine result shown for this position: bar, arrow and candidate lines all read it.
  const liveHere = liveFenRef.current === activeFen ? liveEval : null;
  const shownEval = pickShownEval(nodeEvals[currentNodeId], liveHere, liveDone);

  const activeScore = useMemo(() => {
    if (retryState?.status === 'prompt') return nodeEvals[currentNodeId]?.score ?? null;
    return shownEval?.score ?? null;
  }, [currentNodeId, nodeEvals, retryState?.status, shownEval]);

  const boardArrows: BoardArrow[] = useMemo(() => {
    if (!settings.showBestArrow || (retryState && retryState.status !== 'correct')) return [];
    const list: BoardArrow[] = [];
    if (isPhone) {
      if (phoneLinesOpen) {
        // Candidate lines are open: point at the engine's first choice in this position.
        const bm = shownEval?.bestMove;
        if (bm && bm.length >= 4) {
          list.push({ from: bm.slice(0, 2), to: bm.slice(2, 4), color: '#38BDF8', opacity: 0.85 });
        }
      } else {
        // Otherwise only a move that could have been better gets an arrow: the better move.
        const an = nodeAnalyses[currentNodeId];
        const better = an && BAD_CLASSES.has(an.classification) ? an.bestMoveUci : null;
        if (better && better.length >= 4) {
          list.push({
            from: better.slice(0, 2),
            to: better.slice(2, 4),
            color: '#4ADE80',
            opacity: 0.85,
          });
        }
      }
      return list;
    }
    const bm = shownEval?.bestMove;
    if (bm && bm.length >= 4) {
      const isBadMove =
        nodeAnalyses[currentNodeId]?.classification === 'blunder' ||
        nodeAnalyses[currentNodeId]?.classification === 'mistake';
      list.push({
        from: bm.slice(0, 2),
        to: bm.slice(2, 4),
        // Sky-blue tactical refutation arrow on blunder/mistake, fresh emerald arrow otherwise
        color: isBadMove ? '#38BDF8' : '#4ADE80',
        opacity: 0.85,
      });
    }
    return list;
  }, [
    currentNodeId,
    isPhone,
    nodeAnalyses,
    phoneLinesOpen,
    retryState,
    settings.showBestArrow,
    shownEval,
  ]);

  const moveBadge = useMemo(() => {
    if (!currentNode || !currentNode.to || (retryState && retryState.status !== 'correct')) {
      return null;
    }
    const analysis = nodeAnalyses[currentNode.id];
    if (!analysis) return null;
    return {
      square: currentNode.to,
      classification: analysis.classification,
    };
  }, [currentNode, nodeAnalyses, retryState]);

  // Game over on the board (mate, draw, or the last move of a resigned / flagged game).
  // During a retry the board shows the position before the move, so nothing is over there.
  const boardResult = useMemo(
    () =>
      retryState && retryState.status !== 'correct'
        ? null
        : gameResultAt(tree, currentNode, game),
    [tree, currentNode, game, retryState]
  );

  // Hovering a candidate line on desktop: its arrow, or the position a few moves in.
  const previewPos = linePreview?.kind === 'position' ? linePreview : null;
  const pcArrows: BoardArrow[] = useMemo(() => {
    if (!linePreview) return boardArrows;
    if (linePreview.kind === 'position') return [];
    return [{ from: linePreview.from, to: linePreview.to, color: linePreview.color, opacity: 0.92 }];
  }, [boardArrows, linePreview]);

  const captured = useMemo(() => computeCapturedMaterial(activeFen), [activeFen]);

  // Latest known clock walking back along the active path
  const getClockForColor = useCallback(
    (targetColor: 'w' | 'b'): string | null => {
      if (!tree) return null;
      let cur: MoveNode | undefined = tree.nodes[currentNodeId];
      while (cur) {
        if (cur.color === targetColor && cur.clock) return cur.clock;
        cur = cur.parentId ? tree.nodes[cur.parentId] : undefined;
      }
      return null;
    },
    [currentNodeId, tree]
  );

  const topPlayer = useMemo(() => {
    const isWhiteTop = orientation === 'b';
    const clock = getClockForColor(isWhiteTop ? 'w' : 'b');
    return {
      name: isWhiteTop ? game?.white ?? 'White' : game?.black ?? 'Black',
      rating: isWhiteTop ? game?.whiteRating : game?.blackRating,
      clock,
      isWhite: isWhiteTop,
      capturedPieces: isWhiteTop ? captured.whiteCaptured : captured.blackCaptured,
      advantage: isWhiteTop ? Math.max(0, captured.diff) : Math.max(0, -captured.diff),
    };
  }, [captured, game, getClockForColor, orientation]);

  const bottomPlayer = useMemo(() => {
    const isWhiteBottom = orientation === 'w';
    const clock = getClockForColor(isWhiteBottom ? 'w' : 'b');
    return {
      name: isWhiteBottom ? game?.white ?? 'White' : game?.black ?? 'Black',
      rating: isWhiteBottom ? game?.whiteRating : game?.blackRating,
      clock,
      isWhite: isWhiteBottom,
      capturedPieces: isWhiteBottom ? captured.whiteCaptured : captured.blackCaptured,
      advantage: isWhiteBottom ? Math.max(0, captured.diff) : Math.max(0, -captured.diff),
    };
  }, [captured, game, getClockForColor, orientation]);

  const sidebarProps = {
    locale,
    usernameInput,
    onUsernameInputChange: setUsernameInput,
    activeUsername,
    recentUsers: settings.recentUsers,
    games,
    selectedGameId: game?.id ?? null,
    loadingGames,
    loadingMore,
    hasMoreArchives: archiveIdx < archives.length,
    errorMsg: apiError,
    onSearchUser: (u: string) => void searchUser(u),
    onRefresh: () => activeUsername && void searchUser(activeUsername),
    onLoadMore: () => void loadMoreArchives(),
    onSelectChessComGame: (g: ChessComGameItem) => selectChessComGame(g),
    onLoadPgn: handleLoadPgn,
    onLoadSample: loadSampleGame,
    onPickImage: openImageSetup,
    onManualSetup: () => openManualSetup(activeFen),
  };

  const gamesDrawer = drawerOpen && (
    <div
      className="drawer-backdrop"
      onClick={() => setDrawerOpen(false)}
      role="dialog"
      aria-modal="true"
    >
      <div className="drawer-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <h2>{t(locale, 'tabGames')}</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setDrawerOpen(false)}
            aria-label={t(locale, 'close')}
          >
            <X size={18} />
          </button>
        </div>
        <div className="drawer-body">
          <GameSidebar {...sidebarProps} />
        </div>
      </div>
    </div>
  );

  const overlays = (
    <>
      {gamesDrawer}

      <PositionSetup
        request={setupRequest}
        locale={locale}
        theme={settings.boardTheme}
        onAnalyze={handleAnalyzePosition}
        onClose={() => setSetupRequest(null)}
      />

      {dropActive && !setupRequest && (
        <div className="drop-overlay" aria-hidden="true">
          <span>{t(locale, 'dropOverlay')}</span>
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        settings={settings}
        onChange={updateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );

  if (isPhone) {
    const storedScore = nodeEvals[currentNodeId]?.score ?? null;
    // The chip reads the same result as the engine lines, so the two always agree.
    const phoneScore =
      retryState && retryState.status !== 'correct' ? storedScore : shownEval?.score ?? null;
    const canNext =
      Boolean(tree) &&
      (Boolean(retryState) ||
        Boolean(
          tree &&
            (getNextNodeId(tree, currentNodeId) ?? mainlineResumeId(tree, currentNodeId))
        ));

    return (
      <>
        <PhoneReview
          locale={locale}
          boardTheme={settings.boardTheme}
          soundEnabled={settings.soundEnabled}
          multiPv={settings.multiPv}
          analysisDepth={settings.analysisDepth}
          game={game}
          tree={tree}
          currentNodeId={currentNodeId}
          nodeEvals={nodeEvals}
          nodeAnalyses={nodeAnalyses}
          summary={summary}
          analyzing={analyzing}
          evaluatingVariation={evaluatingVariation}
          progress={progress}
          engineStatus={engineStatus}
          shownEval={shownEval}
          retryState={retryState}
          autoplay={autoplay}
          loadingGames={loadingGames}
          orientation={orientation}
          fen={activeFen}
          lastMove={activeLastMove}
          arrows={boardArrows}
          moveBadge={moveBadge}
          score={phoneScore}
          topPlayer={topPlayer}
          bottomPlayer={bottomPlayer}
          linesOpen={phoneLinesOpen}
          onToggleLines={() => setPhoneLinesOpen((o) => !o)}
          onUserMove={handleUserMove}
          onOpenGames={() => setDrawerOpen(true)}
          onOpenSettings={(tab) => {
            setSettingsTab(tab);
            setSettingsOpen(true);
          }}
          onShare={handleShare}
          onCopyPgn={handleCopyPgn}
          onStartAnalyze={() => game && void startReviewForGame(game, settings.analysisDepth)}
          onStopAnalyze={stopReview}
          onSelectNode={handlePhoneSelectNode}
          onSelectMainlinePly={handleSelectMainlinePly}
          onPrev={handlePhonePrev}
          onNext={handlePhoneNext}
          canNext={canNext}
          onFirst={handleFirst}
          onToggleAutoplay={() => {
            setPhoneLinesOpen(false);
            setAutoplay((a) => !a);
          }}
          onJumpNextError={handlePhoneJumpNextError}
          onOverlayChange={setPhoneOverlayOpen}
          closeTick={phoneCloseTick}
          onFlipBoard={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
          onToggleSound={() =>
            updateSettings({ ...settings, soundEnabled: !settings.soundEnabled })
          }
          onShowBestLine={handleShowBestLine}
          onStartRetry={handleStartRetry}
          onQuitRetry={handleQuitRetry}
          onPlayEngineMove={handlePlayEngineMove}
          onBackToMainline={handlePhoneBackToMainline}
          onDeleteVariation={handleDeleteVariation}
        />
        {overlays}
      </>
    );
  }

  return (
    <div className="app-shell">
      {/* Compact Top Bar */}
      <header className="app-header">
        <div className="header-left">
          <div className="brand">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="brand-icon" width={24} height={24} />
            <span className="brand-name">{t(locale, 'appName')}</span>
          </div>

          <button
            type="button"
            className="games-drawer-trigger hide-mobile"
            onClick={() => setDrawerOpen(true)}
          >
            <FolderOpen size={14} />
            <span>
              {activeUsername
                ? `${activeUsername} · ${games.length}`
                : t(locale, 'tabGames')}
            </span>
          </button>
          <label
            className="games-drawer-trigger scan-trigger hide-mobile"
            title={t(locale, 'scanHeaderTitle')}
            onPointerEnter={warmUpScanner}
          >
            <Camera size={14} />
            <span>{t(locale, 'scanHeaderBtn')}</span>
            <input
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) openImageSetup(file);
              }}
            />
          </label>
        </div>

        <div className="header-actions">
          {game && (
            <>
              <button
                type="button"
                className="btn-ghost"
                onClick={handleCopyPgn}
                title={t(locale, 'copyPgn')}
              >
                <Copy size={15} />
                <span className="hide-mobile">{t(locale, 'copyPgn')}</span>
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={handleShare}
                title={t(locale, 'shareAnalysis')}
              >
                <Share2 size={15} />
                <span>{t(locale, 'shareAnalysis')}</span>
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setSettingsOpen(true)}
            aria-label={t(locale, 'settings')}
            title={t(locale, 'settings')}
          >
            <Settings size={17} />
          </button>
        </div>
      </header>

      {/* Mobile View Switcher */}
      <nav className="mobile-nav" aria-label="View switch">
        <button
          type="button"
          className={`mobile-nav-btn ${mobileView === 'games' ? 'is-active' : ''}`}
          onClick={() => setMobileView('games')}
        >
          <List size={15} />
          <span>{t(locale, 'tabGames')}</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-btn ${mobileView === 'board' ? 'is-active' : ''}`}
          onClick={() => setMobileView('board')}
        >
          <BarChart3 size={15} />
          <span>{t(locale, 'tabReview')}</span>
        </button>
      </nav>

      {/* Focused 2-Column Workspace (Huge Board + Rich Review Panel) */}
      <main className={`workspace mobile-show-${mobileView}`}>
        {/* Mobile-only full-page games list */}
        <aside className="col-mobile-games">
          <GameSidebar {...sidebarProps} />
        </aside>

        <section className="col-board">
          <div className="board-stage">
            <div className="player-bar">
              <div className="player-info">
                <span className={`side-dot ${topPlayer.isWhite ? 'is-white' : 'is-black'}`} />
                <span className="player-name truncate">{topPlayer.name}</span>
                {topPlayer.rating && (
                  <span className="player-rating tabular">({topPlayer.rating})</span>
                )}
                <CapturedStrip
                  pieces={topPlayer.capturedPieces}
                  advantage={topPlayer.advantage}
                  color={topPlayer.isWhite ? 'b' : 'w'}
                />
              </div>
              {topPlayer.clock && <span className="player-clock tabular">{topPlayer.clock}</span>}
            </div>

            <div className="board-row">
              <EvalBar score={activeScore} orientation={orientation} result={boardResult} />
              <div className="board-container">
                <ChessBoard
                  fen={previewPos ? previewPos.fen : activeFen}
                  orientation={orientation}
                  theme={settings.boardTheme}
                  lastMove={previewPos ? { from: previewPos.from, to: previewPos.to } : activeLastMove}
                  arrows={pcArrows}
                  moveBadge={previewPos ? null : moveBadge}
                  result={previewPos ? null : boardResult}
                  onUserMove={handleUserMove}
                />
                {previewPos && <span className="board-preview-tag">{t(locale, 'clPreview')}</span>}
              </div>
            </div>

            <div className="player-bar">
              <div className="player-info">
                <span className={`side-dot ${bottomPlayer.isWhite ? 'is-white' : 'is-black'}`} />
                <span className="player-name truncate">{bottomPlayer.name}</span>
                {bottomPlayer.rating && (
                  <span className="player-rating tabular">({bottomPlayer.rating})</span>
                )}
                <CapturedStrip
                  pieces={bottomPlayer.capturedPieces}
                  advantage={bottomPlayer.advantage}
                  color={bottomPlayer.isWhite ? 'b' : 'w'}
                />
              </div>
              {bottomPlayer.clock && (
                <span className="player-clock tabular">{bottomPlayer.clock}</span>
              )}
            </div>
          </div>
        </section>

        <section className="col-review">
          <ReviewPanel
            locale={locale}
            game={game}
            tree={tree}
            currentNodeId={currentNodeId}
            nodeEvals={nodeEvals}
            nodeAnalyses={nodeAnalyses}
            summary={summary}
            analyzing={analyzing}
            evaluatingVariation={evaluatingVariation}
            progress={progress}
            analysisDepth={settings.analysisDepth}
            multiPv={settings.multiPv}
            engineStatus={engineStatus}
            liveEval={liveHere}
            shownEval={shownEval}
            retryState={retryState}
            autoplay={autoplay}
            soundEnabled={settings.soundEnabled}
            boardTheme={settings.boardTheme}
            orientation={orientation}
            onStartAnalyze={() => game && void startReviewForGame(game, settings.analysisDepth)}
            onStopAnalyze={stopReview}
            onOpenEngineSettings={() => {
              setSettingsTab('engine');
              setSettingsOpen(true);
            }}
            onSelectNode={selectNode}
            onSelectMainlinePly={handleSelectMainlinePly}
            onPrev={handlePrev}
            onNext={handleNext}
            onFirst={handleFirst}
            onLast={handleLast}
            onToggleAutoplay={() => setAutoplay((a) => !a)}
            onJumpNextError={handleJumpNextError}
            onFlipBoard={() => setOrientation((o) => (o === 'w' ? 'b' : 'w'))}
            onToggleSound={() =>
              updateSettings({ ...settings, soundEnabled: !settings.soundEnabled })
            }
            onShowBestLine={handleShowBestLine}
            onStartRetry={handleStartRetry}
            onCancelRetry={() => setRetryState(null)}
            onPlayLine={handlePlayLine}
            onPreviewLine={setLinePreview}
            onBackToMainline={handleBackToMainline}
            onDeleteVariation={handleDeleteVariation}
          />
        </section>
      </main>

      {overlays}
    </div>
  );
};
