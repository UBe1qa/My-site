import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eraser, Hand, ImagePlus, RotateCw, X } from 'lucide-react';
import type { BoardThemeId, Locale } from '../types/chess';
import { t, type TranslationKey } from '../i18n';
import { BOARD_THEMES } from './ChessBoard';
import { ChessPiece, type PieceCode } from './ChessPieces';
import {
  EMPTY_PLACEMENT,
  START_PLACEMENT,
  checkPosition,
  gridToFen,
  placementToGrid,
  rotateGrid,
  type Grid,
  type PositionProblem,
} from '../lib/position';
import { scanBoardImage, type ScanResult } from '../lib/scan';
import { useBackClose } from '../lib/useBackClose';

/** What opened the window: a picture to read, or a position to start editing from. */
export type SetupRequest =
  | { kind: 'image'; blob: Blob; key: number }
  | { kind: 'manual'; fen: string; key: number };

interface PositionSetupProps {
  request: SetupRequest | null;
  locale: Locale;
  theme: BoardThemeId;
  onAnalyze: (fen: string) => void;
  onClose: () => void;
}

/** Below this the square gets a ring: "look at this one". The library's own floor is 0.7. */
const DOUBT_BELOW = 0.8;
const FILES = 'abcdefgh';

type Tool = 'hand' | 'erase' | PieceCode;

const PALETTE: PieceCode[][] = [
  ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP'],
  ['bK', 'bQ', 'bR', 'bB', 'bN', 'bP'],
];

function letterToCode(letter: string): PieceCode | null {
  if (!letter) return null;
  const white = letter === letter.toUpperCase();
  return `${white ? 'w' : 'b'}${letter.toUpperCase()}` as PieceCode;
}

function codeToLetter(code: PieceCode): string {
  return code[0] === 'w' ? code[1] : code[1].toLowerCase();
}

const PROBLEM_KEY: Record<PositionProblem, TranslationKey> = {
  whiteKing: 'psProbWhiteKing',
  blackKing: 'psProbBlackKing',
  pawnOnEdge: 'psProbPawnEdge',
  tooMany: 'psProbTooMany',
  waitingSideInCheck: 'psProbCheck',
};

type Phase = 'scanning' | 'notFound' | 'failed' | 'edit';

export const PositionSetup: React.FC<PositionSetupProps> = ({
  request,
  locale,
  theme,
  onAnalyze,
  onClose,
}) => {
  const open = request !== null;
  useBackClose(open, onClose);

  const [phase, setPhase] = useState<Phase>('edit');
  const [grid, setGrid] = useState<Grid>(() => placementToGrid(START_PLACEMENT));
  const [doubt, setDoubt] = useState<boolean[][] | null>(null);
  const [turn, setTurn] = useState<'w' | 'b'>('w');
  const [tool, setTool] = useState<Tool>('hand');
  const [held, setHeld] = useState<{ r: number; c: number } | null>(null);
  const [scan, setScan] = useState<ScanResult | null>(null);
  // Made in the same render as the request, so the picture never points at an old, freed address.
  const imageUrl = useMemo(
    () => (request?.kind === 'image' ? URL.createObjectURL(request.blob) : null),
    [request]
  );
  useEffect(() => {
    if (!imageUrl) return;
    return () => URL.revokeObjectURL(imageUrl);
  }, [imageUrl]);
  const [fenDraft, setFenDraft] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Start over whenever a new request arrives.
  useEffect(() => {
    if (!request) return;
    setTool('hand');
    setHeld(null);
    setFenDraft(null);
    setScan(null);
    setDoubt(null);
    if (request.kind === 'manual') {
      const parts = request.fen.split(' ');
      setGrid(placementToGrid(parts[0] || START_PLACEMENT));
      setTurn(parts[1] === 'b' ? 'b' : 'w');
      setPhase('edit');
      return;
    }

    setPhase('scanning');
    setTurn('w');
    let cancelled = false;
    scanBoardImage(request.blob)
      .then((res) => {
        if (cancelled) return;
        if (!res) {
          setPhase('notFound');
          return;
        }
        setScan(res);
        setGrid(placementToGrid(res.placement));
        setDoubt(res.confidence.map((row) => row.map((p) => p < DOUBT_BELOW)));
        setPhase('edit');
      })
      .catch(() => {
        if (!cancelled) setPhase('failed');
      });
    return () => {
      cancelled = true;
    };
  }, [request]);

  const problems = useMemo(() => {
    if (request?.kind !== 'image') return checkPosition(grid, turn);
    // Side to move is picked with the analyse buttons; only complain about the board itself,
    // or about check when neither side could be the one to move.
    const w = checkPosition(grid, 'w');
    const b = checkPosition(grid, 'b');
    return w.length && b.length ? w : w.filter((p) => p !== 'waitingSideInCheck');
  }, [grid, turn, request]);
  const fen = useMemo(() => gridToFen(grid, turn), [grid, turn]);
  const doubtCount = useMemo(
    () => (doubt ? doubt.reduce((n, row) => n + row.filter(Boolean).length, 0) : 0),
    [doubt]
  );

  const clearDoubt = useCallback((r: number, c: number) => {
    setDoubt((prev) => {
      if (!prev || !prev[r][c]) return prev;
      const next = prev.map((row) => row.slice());
      next[r][c] = false;
      return next;
    });
  }, []);

  const setCell = useCallback((r: number, c: number, letter: string) => {
    setGrid((prev) => {
      const next = prev.map((row) => row.slice());
      next[r][c] = letter;
      return next;
    });
  }, []);

  const handleSquare = useCallback(
    (r: number, c: number) => {
      setFenDraft(null);
      clearDoubt(r, c);
      if (tool === 'erase') {
        setCell(r, c, '');
        return;
      }
      if (tool !== 'hand') {
        const letter = codeToLetter(tool);
        // Tapping the same piece again takes it off, so one tool can both place and remove.
        setCell(r, c, grid[r][c] === letter ? '' : letter);
        return;
      }
      // Hand: tap a piece, then tap where it goes.
      if (held) {
        if (held.r === r && held.c === c) {
          setHeld(null);
          return;
        }
        const moving = grid[held.r][held.c];
        setGrid((prev) => {
          const next = prev.map((row) => row.slice());
          next[held.r][held.c] = '';
          next[r][c] = moving;
          return next;
        });
        setHeld(null);
        return;
      }
      if (grid[r][c]) setHeld({ r, c });
    },
    [clearDoubt, grid, held, setCell, tool]
  );

  const rotate = useCallback(() => {
    setGrid((g) => rotateGrid(g));
    setDoubt((d) => (d ? rotateGrid(d.map((row) => row.map((v) => (v ? 'x' : '')))).map((row) => row.map(Boolean)) : d));
    setHeld(null);
    setFenDraft(null);
  }, []);

  const resetTo = useCallback((placement: string) => {
    setGrid(placementToGrid(placement));
    setDoubt(null);
    setHeld(null);
    setFenDraft(null);
  }, []);

  const applyFenDraft = useCallback((value: string) => {
    setFenDraft(value);
    const parts = value.trim().split(/\s+/);
    const rows = (parts[0] ?? '').split('/');
    if (rows.length !== 8) return;
    const g = placementToGrid(parts[0]);
    setGrid(g);
    setDoubt(null);
    if (parts[1] === 'w' || parts[1] === 'b') setTurn(parts[1]);
  }, []);

  const pickFile = useCallback((file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    // Hand the new picture back through the same path as a paste or drop.
    window.dispatchEvent(new CustomEvent('movelens:image', { detail: file }));
  }, []);

  if (!open) return null;

  const palette = BOARD_THEMES[theme] ?? BOARD_THEMES.forest;
  const canAnalyze = phase === 'edit' && problems.length === 0;

  const boxStyle =
    scan && imageUrl
      ? {
          left: `${(scan.box.x0 / scan.imageWidth) * 100}%`,
          top: `${(scan.box.y0 / scan.imageHeight) * 100}%`,
          width: `${((scan.box.x1 - scan.box.x0) / scan.imageWidth) * 100}%`,
          height: `${((scan.box.y1 - scan.box.y0) / scan.imageHeight) * 100}%`,
        }
      : null;

  return (
    <div className="modal-backdrop ps-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-sheet ps-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{t(locale, request.kind === 'image' ? 'psTitleImage' : 'psTitleManual')}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t(locale, 'close')}>
            <X size={18} />
          </button>
        </div>

        {phase !== 'edit' ? (
          <div className="ps-status">
            {imageUrl && (
              <div className={`ps-shot ps-shot-big ${phase === 'scanning' ? 'is-scanning' : ''}`}>
                <img src={imageUrl} alt="" />
                {phase === 'scanning' && <span className="ps-scanline" aria-hidden="true" />}
              </div>
            )}
            {phase === 'scanning' ? (
              <p className="ps-status-text" role="status">
                <strong>{t(locale, 'psScanning')}</strong>
                <span>{t(locale, 'psScanningHint')}</span>
              </p>
            ) : (
              <>
                <p className="ps-status-text" role="alert">
                  <strong>{t(locale, phase === 'notFound' ? 'psNotFound' : 'psFailed')}</strong>
                  <span>{t(locale, phase === 'notFound' ? 'psNotFoundHint' : 'psFailedHint')}</span>
                </p>
                <div className="ps-status-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
                    <ImagePlus size={15} />
                    <span>{t(locale, 'psOtherImage')}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => {
                      resetTo(START_PLACEMENT);
                      setPhase('edit');
                    }}
                  >
                    {t(locale, 'psPlaceByHand')}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="ps-body">
            <div className="ps-board-col">
              <div className="ps-board" role="grid" aria-label={t(locale, 'psBoardLabel')}>
                {grid.map((row, r) =>
                  row.map((cell, c) => {
                    const light = (r + c) % 2 === 0;
                    const code = letterToCode(cell);
                    const isHeld = held?.r === r && held?.c === c;
                    const isDoubt = Boolean(doubt?.[r][c]);
                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        role="gridcell"
                        className={`ps-sq ${isHeld ? 'is-held' : ''} ${isDoubt ? 'is-doubt' : ''}`}
                        style={{ backgroundColor: light ? palette.light : palette.dark }}
                        onClick={() => handleSquare(r, c)}
                        aria-label={`${FILES[c]}${8 - r}`}
                      >
                        {code && <ChessPiece piece={code} className="ps-piece" />}
                        {c === 0 && (
                          <span className="ps-coord ps-coord-rank" style={{ color: light ? palette.lightCoord : palette.darkCoord }}>
                            {8 - r}
                          </span>
                        )}
                        {r === 7 && (
                          <span className="ps-coord ps-coord-file" style={{ color: light ? palette.lightCoord : palette.darkCoord }}>
                            {FILES[c]}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="ps-palette" role="toolbar" aria-label={t(locale, 'psPaletteLabel')}>
                <button
                  type="button"
                  className={`ps-tool ${tool === 'hand' ? 'is-active' : ''}`}
                  onClick={() => setTool('hand')}
                  title={t(locale, 'psToolHand')}
                  aria-label={t(locale, 'psToolHand')}
                >
                  <Hand size={18} />
                </button>
                {PALETTE.flat().map((code) => (
                  <button
                    key={code}
                    type="button"
                    className={`ps-tool ${tool === code ? 'is-active' : ''}`}
                    onClick={() => {
                      setTool(code);
                      setHeld(null);
                    }}
                    aria-label={code}
                  >
                    <ChessPiece piece={code} className="ps-tool-piece" />
                  </button>
                ))}
                <button
                  type="button"
                  className={`ps-tool ${tool === 'erase' ? 'is-active' : ''}`}
                  onClick={() => {
                    setTool('erase');
                    setHeld(null);
                  }}
                  title={t(locale, 'psToolErase')}
                  aria-label={t(locale, 'psToolErase')}
                >
                  <Eraser size={18} />
                </button>
              </div>
            </div>

            <div className="ps-side">
              {imageUrl && scan && (
                <div className="ps-source">
                  <div className="ps-shot">
                    <img src={imageUrl} alt="" />
                    {boxStyle && <span className="ps-shot-box" style={boxStyle} />}
                  </div>
                  <p className={`ps-read-note ${doubtCount ? 'is-warn' : ''}`}>
                    {doubtCount
                      ? t(locale, 'psReadDoubt', { n: doubtCount })
                      : t(locale, 'psReadOk')}
                    {scan.flipped && <> {t(locale, 'psReadFlipped')}</>}
                  </p>
                </div>
              )}

              {request.kind === 'manual' && (
              <div className="ps-group">
                <span className="ps-label">{t(locale, 'psTurn')}</span>
                <div className="ps-turn" role="radiogroup">
                  {(['w', 'b'] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      role="radio"
                      aria-checked={turn === side}
                      className={`ps-turn-btn is-${side} ${turn === side ? 'is-active' : ''}`}
                      onClick={() => {
                        setTurn(side);
                        setFenDraft(null);
                      }}
                    >
                      <span className="ps-turn-stone" aria-hidden="true" />
                      {t(locale, side === 'w' ? 'psTurnWhite' : 'psTurnBlack')}
                    </button>
                  ))}
                </div>
              </div>
              )}

              <div className="ps-tools-row">
                <button type="button" className="btn-ghost-sm" onClick={rotate}>
                  <RotateCw size={14} />
                  <span>{t(locale, 'psRotate')}</span>
                </button>
                <button type="button" className="btn-ghost-sm" onClick={() => resetTo(START_PLACEMENT)}>
                  {t(locale, 'psStartPos')}
                </button>
                <button type="button" className="btn-ghost-sm" onClick={() => resetTo(EMPTY_PLACEMENT)}>
                  {t(locale, 'psClear')}
                </button>
                <button type="button" className="btn-ghost-sm" onClick={() => fileRef.current?.click()}>
                  <ImagePlus size={14} />
                  <span>{t(locale, 'psOtherImage')}</span>
                </button>
              </div>

              <label className="ps-group">
                <span className="ps-label">FEN</span>
                <input
                  className="text-input ps-fen"
                  value={fenDraft ?? fen}
                  onChange={(e) => applyFenDraft(e.target.value)}
                  onBlur={() => setFenDraft(null)}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoComplete="off"
                />
              </label>

              {problems.length > 0 && (
                <ul className="ps-problems" role="alert">
                  {problems.map((p) => (
                    <li key={p}>{t(locale, PROBLEM_KEY[p])}</li>
                  ))}
                </ul>
              )}

              {request.kind === 'image' ? (
                // A picture cannot show whose turn it is, so the side to move is the last tap:
                // one button per side, each starts the analysis.
                <div className="ps-actions is-two">
                  <span className="ps-actions-hint">{t(locale, 'psTurnHint')}</span>
                  {(['w', 'b'] as const).map((side) => {
                    const ok = phase === 'edit' && checkPosition(grid, side).length === 0;
                    return (
                      <button
                        key={side}
                        type="button"
                        className={`btn ps-go is-${side}`}
                        disabled={!ok}
                        onClick={() => onAnalyze(gridToFen(grid, side))}
                      >
                        <span className="ps-turn-stone" aria-hidden="true" />
                        {t(locale, side === 'w' ? 'psGoWhite' : 'psGoBlack')}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="ps-actions">
                  <button type="button" className="btn btn-secondary" onClick={onClose}>
                    {t(locale, 'psCancel')}
                  </button>
                  <button
                    type="button"
                    className="btn ps-go"
                    disabled={!canAnalyze}
                    onClick={() => onAnalyze(fen)}
                  >
                    {t(locale, 'psAnalyze')}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            pickFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
};
