import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Crown, Flag } from 'lucide-react';
import type { BoardThemeId, MoveClassification } from '../types/chess';
import { CLASSIFICATION_META } from '../lib/eval';
import { computeSlides, type SlideSpec } from '../lib/boardAnim';
import type { GameResult } from '../lib/result';
import { MoveBadge } from './MoveBadge';
import { ChessPiece, type PieceCode } from './ChessPieces';

export interface BoardArrow {
  from: string;
  to: string;
  color: string;
  opacity?: number;
}

interface ChessBoardProps {
  fen: string;
  orientation: 'w' | 'b';
  theme: BoardThemeId;
  lastMove?: { from: string; to: string } | null;
  arrows?: BoardArrow[];
  moveBadge?: { square: string; classification: MoveClassification } | null;
  /** Game over in this position: both kings get a small win / loss / draw marker. */
  result?: GameResult | null;
  onUserMove?: (from: string, to: string, promotion?: string) => boolean;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

export const BOARD_THEMES: Record<
  BoardThemeId,
  { light: string; dark: string; lightCoord: string; darkCoord: string; lastMove: string }
> = {
  forest: {
    light: '#ECECD4',
    dark: '#678C61',
    lightCoord: '#567651',
    darkCoord: '#F2F2DF',
    lastMove: 'rgba(246, 210, 72, 0.48)',
  },
  walnut: {
    light: '#E7D8C3',
    dark: '#9C7351',
    lightCoord: '#8A6242',
    darkCoord: '#EFE2CE',
    lastMove: 'rgba(245, 197, 66, 0.44)',
  },
  slate: {
    light: '#D9E0E8',
    dark: '#63768D',
    lightCoord: '#526479',
    darkCoord: '#E8EEF4',
    lastMove: 'rgba(56, 189, 248, 0.38)',
  },
  sage: {
    light: '#E3E8DC',
    dark: '#6C8468',
    lightCoord: '#576C54',
    darkCoord: '#EDF2E7',
    lastMove: 'rgba(250, 204, 21, 0.4)',
  },
};

function squareToGridPos(square: string, orientation: 'w' | 'b'): { col: number; row: number } | null {
  if (square.length < 2) return null;
  const fileIdx = FILES.indexOf(square[0] as (typeof FILES)[number]);
  const rankIdx = RANKS.indexOf(square[1] as (typeof RANKS)[number]);
  if (fileIdx === -1 || rankIdx === -1) return null;
  return {
    col: orientation === 'w' ? fileIdx : 7 - fileIdx,
    row: orientation === 'w' ? rankIdx : 7 - rankIdx,
  };
}

function squareToCoords(square: string, orientation: 'w' | 'b'): { x: number; y: number } | null {
  const pos = squareToGridPos(square, orientation);
  if (!pos) return null;
  return { x: pos.col + 0.5, y: pos.row + 0.5 };
}

/** Both last-move squares take the move's classification colour (from and to). */
function badgeSquareTint(cls: MoveClassification): string {
  const hex = CLASSIFICATION_META[cls].color;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, 0.5)`;
}

interface DragState {
  from: string;
  piece: PieceCode;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  hoverSquare: string | null;
}

export const ChessBoard: React.FC<ChessBoardProps> = React.memo(({
  fen,
  orientation,
  theme,
  lastMove,
  arrows = [],
  moveBadge,
  result,
  onUserMove,
}) => {
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const skipNextAnimRef = useRef(false);
  const prevPositionRef = useRef<{ fen: string; lastMove: { from: string; to: string } | null }>({
    fen,
    lastMove: lastMove ?? null,
  });
  const slideSpecRef = useRef<{ fen: string; slides: SlideSpec[] }>({ fen, slides: [] });

  const palette = BOARD_THEMES[theme] ?? BOARD_THEMES.forest;

  const { boardMap, legalTargets, checkedKingSquare, kingSquares, sideToMove } = useMemo(() => {
    const chess = new Chess();
    try {
      chess.load(fen);
    } catch {
      // fallback
    }

    const map = new Map<string, PieceCode>();
    let kingSq: string | null = null;
    const kings: { w: string | null; b: string | null } = { w: null, b: null };
    const turn = chess.turn();
    const inCheck = chess.inCheck();

    const grid = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = grid[r][c];
        if (!cell) continue;
        const sq = `${FILES[c]}${RANKS[r]}`;
        const code = `${cell.color}${cell.type.toUpperCase()}` as PieceCode;
        map.set(sq, code);
        if (cell.type === 'k') kings[cell.color] = sq;
        if (inCheck && cell.type === 'k' && cell.color === turn) {
          kingSq = sq;
        }
      }
    }

    const activeSq = drag?.from ?? selectedSquare;
    const targets = new Set<string>();
    if (activeSq) {
      const moves = chess.moves({ square: activeSq as never, verbose: true });
      for (const m of moves) {
        targets.add(m.to);
      }
    }

    return {
      boardMap: map,
      legalTargets: targets,
      checkedKingSquare: kingSq,
      kingSquares: kings,
      sideToMove: turn,
    };
  }, [fen, selectedSquare, drag?.from]);

  useEffect(() => {
    setSelectedSquare(null);
    setDrag(null);
  }, [fen]);

  const pointToSquare = (clientX: number, clientY: number): string | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relY < 0 || relX >= rect.width || relY >= rect.height) return null;
    const col = Math.min(7, Math.max(0, Math.floor((relX / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor((relY / rect.height) * 8)));
    const file = orientation === 'w' ? FILES[col] : FILES[7 - col];
    const rank = orientation === 'w' ? RANKS[row] : RANKS[7 - row];
    return `${file}${rank}`;
  };

  const tryMove = (from: string, to: string, viaDrag: boolean): boolean => {
    if (!onUserMove || from === to) return false;
    const piece = boardMap.get(from);
    const isPawnPromo =
      piece &&
      piece[1] === 'P' &&
      ((piece[0] === 'w' && to[1] === '8') || (piece[0] === 'b' && to[1] === '1'));
    if (viaDrag) skipNextAnimRef.current = true;
    const ok = onUserMove(from, to, isPawnPromo ? 'q' : undefined);
    if (!ok) {
      skipNextAnimRef.current = false;
    } else {
      setSelectedSquare(null);
    }
    return ok;
  };

  // Global pointer listeners while dragging
  useEffect(() => {
    if (!drag) return;

    const onPointerMove = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      const hoverSquare = pointToSquare(e.clientX, e.clientY);
      setDrag((prev) =>
        prev
          ? {
              ...prev,
              x: e.clientX,
              y: e.clientY,
              moved: prev.moved || dist > 6,
              hoverSquare,
            }
          : null
      );
    };

    const onPointerUp = (e: PointerEvent) => {
      const targetSq = pointToSquare(e.clientX, e.clientY);
      const wasDrag = drag.moved;
      const fromSq = drag.from;
      setDrag(null);

      if (wasDrag) {
        if (targetSq && targetSq !== fromSq && legalTargets.has(targetSq)) {
          tryMove(fromSq, targetSq, true);
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [drag, legalTargets]);

  const handleSquarePointerDown = (e: React.PointerEvent, sq: string) => {
    if (!onUserMove || e.button !== 0) return;

    // If clicking a legal target for an already selected piece, move immediately
    if (selectedSquare && selectedSquare !== sq && legalTargets.has(sq)) {
      e.preventDefault();
      tryMove(selectedSquare, sq, false);
      return;
    }

    const piece = boardMap.get(sq);
    if (piece && piece[0] === sideToMove) {
      e.preventDefault();
      setSelectedSquare((prev) => (prev === sq ? sq : sq));
      setDrag({
        from: sq,
        piece,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        hoverSquare: sq,
      });
    } else {
      setSelectedSquare(null);
    }
  };

  // Which pieces slide for this position. Decided once per position change, so flipping the
  // board or re-rendering does not replay it. Stepping back slides the piece backwards.
  const slides = useMemo(() => {
    if (slideSpecRef.current.fen !== fen) {
      let next: SlideSpec[] = [];
      if (skipNextAnimRef.current) {
        skipNextAnimRef.current = false;
      } else {
        next = computeSlides({
          prevFen: prevPositionRef.current.fen,
          prevLastMove: prevPositionRef.current.lastMove,
          fen,
          lastMove: lastMove ?? null,
        });
      }
      slideSpecRef.current = { fen, slides: next };
    }
    return slideSpecRef.current.slides;
  }, [fen, lastMove]);

  useEffect(() => {
    prevPositionRef.current = { fen, lastMove: lastMove ?? null };
  }, [fen, lastMove]);

  const slideForSquare = (sq: string) => {
    const spec = slides.find((s) => s.to === sq);
    if (!spec) return null;
    const pFrom = squareToGridPos(spec.from, orientation);
    const pTo = squareToGridPos(spec.to, orientation);
    if (!pFrom || !pTo) return null;
    return {
      dxPct: (pFrom.col - pTo.col) * 100,
      dyPct: (pFrom.row - pTo.row) * 100,
      key: `${fen}-${spec.from}-${spec.to}`,
    };
  };

  const displayRanks = orientation === 'w' ? RANKS : [...RANKS].reverse();
  const displayFiles = orientation === 'w' ? FILES : [...FILES].reverse();
  const squarePx = boardRef.current ? boardRef.current.getBoundingClientRect().width / 8 : 64;

  return (
    <div className="board-frame" ref={boardRef} role="region" aria-label="Chessboard">
      <div className="board-grid">
        {displayRanks.map((rank, rowIdx) =>
          displayFiles.map((file, colIdx) => {
            const sq = `${file}${rank}`;
            const fileOrig = FILES.indexOf(file);
            const rankOrig = RANKS.indexOf(rank);
            const isLight = (fileOrig + rankOrig) % 2 === 0;
            const piece = boardMap.get(sq);
            const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
            const isSelected = selectedSquare === sq;
            const isLegal = legalTargets.has(sq);
            const isChecked = checkedKingSquare === sq;
            const isDragOrigin = Boolean(drag?.moved && drag.from === sq);
            const isDragHover = Boolean(drag?.moved && drag.hoverSquare === sq && isLegal);
            const badge = moveBadge && moveBadge.square === sq ? moveBadge : null;
            const kingSide = result
              ? kingSquares.w === sq
                ? 'w'
                : kingSquares.b === sq
                ? 'b'
                : null
              : null;
            const kingMark =
              result && kingSide
                ? result.winner === null
                  ? 'draw'
                  : result.winner === kingSide
                  ? 'win'
                  : 'loss'
                : null;
            const customTint =
              moveBadge && isLast ? badgeSquareTint(moveBadge.classification) : null;
            const animOffset = piece && !isDragOrigin ? slideForSquare(sq) : null;
            const shouldAnimate = animOffset !== null;

            return (
              <div
                key={sq}
                className={`board-square ${isSelected ? 'is-selected' : ''} ${
                  isChecked ? 'is-checked' : ''
                } ${isDragHover ? 'is-drop-hover' : ''}`}
                style={{
                  backgroundColor: isLight ? palette.light : palette.dark,
                }}
                onPointerDown={(e) => handleSquarePointerDown(e, sq)}
              >
                {(isLast || customTint) && (
                  <div
                    className="square-overlay"
                    style={{ backgroundColor: customTint ?? palette.lastMove }}
                  />
                )}

                {isLegal && (
                  <div className={piece ? 'legal-capture-ring' : 'legal-move-dot'} />
                )}

                {colIdx === 0 && (
                  <span
                    className="coord-rank"
                    style={{ color: isLight ? palette.lightCoord : palette.darkCoord }}
                  >
                    {rank}
                  </span>
                )}
                {rowIdx === 7 && (
                  <span
                    className="coord-file"
                    style={{ color: isLight ? palette.lightCoord : palette.darkCoord }}
                  >
                    {file}
                  </span>
                )}

                {piece && (
                  <div
                    key={animOffset ? animOffset.key : sq}
                    className={`piece-wrap ${isDragOrigin ? 'is-dragging-origin' : ''} ${
                      shouldAnimate ? 'is-sliding' : ''
                    } ${piece[0] === sideToMove ? 'is-movable' : ''}`}
                    style={
                      animOffset
                        ? ({
                            '--slide-x': `${animOffset.dxPct}%`,
                            '--slide-y': `${animOffset.dyPct}%`,
                          } as React.CSSProperties)
                        : undefined
                    }
                  >
                    <ChessPiece piece={piece} className="piece-svg" />
                  </div>
                )}

                {badge && (
                  <div className="square-badge" key={`${sq}-${badge.classification}`}>
                    <MoveBadge cls={badge.classification} size="100%" />
                  </div>
                )}

                {kingMark && (
                  <div
                    className={`king-mark is-${kingMark} ${badge ? 'is-left' : ''}`}
                    key={`${sq}-${kingMark}`}
                  >
                    {kingMark === 'win' ? (
                      <Crown strokeWidth={2.6} />
                    ) : kingMark === 'draw' ? (
                      <span>½</span>
                    ) : result?.mate ? (
                      <span>#</span>
                    ) : (
                      <Flag strokeWidth={2.6} />
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {arrows.length > 0 && (
        <svg className="board-arrows-layer" viewBox="0 0 8 8" preserveAspectRatio="none">
          {arrows.map((arrow, idx) => {
            const p1 = squareToCoords(arrow.from, orientation);
            const p2 = squareToCoords(arrow.to, orientation);
            if (!p1 || !p2) return null;

            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 0.01) return null;

            const ux = dx / dist;
            const uy = dy / dist;
            const headLen = 0.36;
            const headWidth = 0.27;
            const shaftWidth = 0.13;
            const startOffset = 0.16;
            const endOffset = 0.08;

            const sx = p1.x + ux * startOffset;
            const sy = p1.y + uy * startOffset;
            const tipX = p2.x - ux * endOffset;
            const tipY = p2.y - uy * endOffset;
            const baseX = tipX - ux * headLen;
            const baseY = tipY - uy * headLen;

            const px = -uy;
            const py = ux;

            const poly = [
              `${sx + px * (shaftWidth / 2)},${sy + py * (shaftWidth / 2)}`,
              `${baseX + px * (shaftWidth / 2)},${baseY + py * (shaftWidth / 2)}`,
              `${baseX + px * headWidth},${baseY + py * headWidth}`,
              `${tipX},${tipY}`,
              `${baseX - px * headWidth},${baseY - py * headWidth}`,
              `${baseX - px * (shaftWidth / 2)},${baseY - py * (shaftWidth / 2)}`,
              `${sx - px * (shaftWidth / 2)},${sy - py * (shaftWidth / 2)}`,
            ].join(' ');

            return (
              <polygon
                key={`${arrow.from}-${arrow.to}-${idx}`}
                points={poly}
                fill={arrow.color}
                fillOpacity={arrow.opacity ?? 0.86}
              />
            );
          })}
        </svg>
      )}

      {drag?.moved && (
        <div
          className="drag-ghost"
          style={{
            width: squarePx,
            height: squarePx,
            transform: `translate3d(${drag.x - squarePx / 2}px, ${drag.y - squarePx / 2}px, 0) scale(1.12)`,
          }}
        >
          <ChessPiece piece={drag.piece} className="piece-svg" />
        </div>
      )}
    </div>
  );
});

ChessBoard.displayName = 'ChessBoard';
