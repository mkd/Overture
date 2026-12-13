import { toFullFen, type Side } from '@overture/core';
import { Chess, type Move, type Square } from 'chess.js';
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { BoardOverlayArrow, BoardPreset } from '../../lib/types';
import { PieceSvg, type PieceCode } from './PieceSvg';

interface ChessboardProps {
  fen: string;
  orientation: Side;
  preset: BoardPreset;
  interactive?: boolean;
  lastMove?: { from: string; to: string } | null;
  feedbackSquare?: { square: string; tone: 'sage' | 'brass' | 'crimson' } | null;
  arrows?: BoardOverlayArrow[];
  onMove?: (move: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }) => void;
  onToggleArrow?: (arrow: { from: string; to: string }) => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const PROMO_PIECES: Array<'q' | 'r' | 'b' | 'n'> = ['q', 'r', 'b', 'n'];

function squareToGrid(
  square: string,
  orientation: Side
): { col: number; row: number } | null {
  const fileChar = square[0];
  const rankChar = square[1];
  if (!fileChar || !rankChar) return null;
  const fileIdx = fileChar.charCodeAt(0) - 97;
  const rankIdx = Number(rankChar) - 1;
  if (fileIdx < 0 || fileIdx > 7 || rankIdx < 0 || rankIdx > 7) return null;

  return {
    col: orientation === 'white' ? fileIdx : 7 - fileIdx,
    row: orientation === 'white' ? 7 - rankIdx : rankIdx,
  };
}

function gridToSquare(row: number, col: number, orientation: Side): string {
  const fileIdx = orientation === 'white' ? col : 7 - col;
  const rankIdx = orientation === 'white' ? 7 - row : row;
  const file = FILES[fileIdx] ?? 'a';
  return `${file}${rankIdx + 1}`;
}

function arrowStrokeColor(color: BoardOverlayArrow['color']): string {
  switch (color) {
    case 'sage':
      return 'rgba(95, 167, 119, 0.88)';
    case 'crimson':
      return 'rgba(201, 106, 106, 0.88)';
    case 'engine':
      return 'rgba(130, 174, 212, 0.82)';
    case 'brass':
    default:
      return 'rgba(201, 169, 110, 0.88)';
  }
}

export function Chessboard({
  fen,
  orientation,
  preset,
  interactive = true,
  lastMove,
  feedbackSquare,
  arrows = [],
  onMove,
  onToggleArrow,
}: ChessboardProps) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: string; to: string } | null>(
    null
  );
  const [dragState, setDragState] = useState<{
    from: string;
    piece: PieceCode;
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
    sizePx: number;
  } | null>(null);
  const rightDragFromRef = useRef<string | null>(null);

  const game = useMemo(() => {
    try {
      return new Chess(toFullFen(fen));
    } catch {
      return new Chess();
    }
  }, [fen]);

  const boardMatrix = useMemo(() => game.board(), [game]);
  const turn = game.turn();

  const legalMovesForSelected = useMemo(() => {
    if (!interactive || !selectedSquare) return new Map<string, Move[]>();
    const moves = game.moves({ square: selectedSquare as Square, verbose: true });
    const byDest = new Map<string, Move[]>();
    for (const m of moves) {
      const list = byDest.get(m.to) ?? [];
      list.push(m);
      byDest.set(m.to, list);
    }
    return byDest;
  }, [game, interactive, selectedSquare]);

  const getPieceAtSquare = (sq: string): PieceCode | null => {
    const fileIdx = (sq.charCodeAt(0) - 97) | 0;
    const rankIdx = Number(sq[1]) - 1;
    const cell = boardMatrix[7 - rankIdx]?.[fileIdx];
    if (!cell) return null;
    return `${cell.color}${cell.type.toUpperCase()}` as PieceCode;
  };

  const getSquareFromPoint = (clientX: number, clientY: number): string | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }
    const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
    return gridToSquare(row, col, orientation);
  };

  const commitMove = (from: string, to: string) => {
    if (!interactive || !onMove) return;
    const candidates = game.moves({ square: from as Square, verbose: true }).filter(m => m.to === to);
    if (candidates.length === 0) return;

    const needsPromotion = candidates.some(m => Boolean(m.promotion));
    if (needsPromotion) {
      setPendingPromotion({ from, to });
      setSelectedSquare(null);
      return;
    }

    setSelectedSquare(null);
    onMove({ from, to });
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (pendingPromotion) return;
    const sq = getSquareFromPoint(e.clientX, e.clientY);
    if (!sq) return;

    if (e.button === 2) {
      rightDragFromRef.current = sq;
      return;
    }
    if (e.button !== 0 || !interactive) return;

    // Clicking a highlighted destination executes the move immediately
    if (selectedSquare && legalMovesForSelected.has(sq)) {
      commitMove(selectedSquare, sq);
      return;
    }

    const piece = getPieceAtSquare(sq);
    if (!piece || piece[0] !== turn) {
      setSelectedSquare(null);
      return;
    }

    const rect = boardRef.current?.getBoundingClientRect();
    const sizePx = rect ? rect.width / 8 : 56;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedSquare(sq);
    setDragState({
      from: sq,
      piece,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      active: false,
      sizePx,
    });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragState) return;
    const dist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
    setDragState(prev =>
      prev
        ? {
            ...prev,
            x: e.clientX,
            y: e.clientY,
            active: prev.active || dist > 6,
          }
        : null
    );
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      const from = rightDragFromRef.current;
      rightDragFromRef.current = null;
      const to = getSquareFromPoint(e.clientX, e.clientY);
      if (from && to && from !== to && onToggleArrow) {
        onToggleArrow({ from, to });
      }
      return;
    }

    if (!dragState) return;
    const current = dragState;
    setDragState(null);

    if (current.active) {
      const target = getSquareFromPoint(e.clientX, e.clientY);
      if (target && target !== current.from) {
        commitMove(current.from, target);
      }
    }
  };

  const squares = useMemo(() => {
    const out: Array<{
      sq: string;
      isLight: boolean;
      piece: PieceCode | null;
      rankLabel: string | null;
      fileLabel: string | null;
    }> = [];

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = gridToSquare(row, col, orientation);
        const fileIdx = (sq.charCodeAt(0) - 97) | 0;
        const rankIdx = Number(sq[1]) - 1;
        const isLight = (fileIdx + rankIdx) % 2 === 1;
        const cell = boardMatrix[7 - rankIdx]?.[fileIdx];
        const piece = cell ? (`${cell.color}${cell.type.toUpperCase()}` as PieceCode) : null;

        out.push({
          sq,
          isLight,
          piece,
          rankLabel: col === 0 ? sq[1] ?? null : null,
          fileLabel: row === 7 ? sq[0] ?? null : null,
        });
      }
    }
    return out;
  }, [boardMatrix, orientation]);

  return (
    <div
      ref={boardRef}
      className="board-frame"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onContextMenu={e => e.preventDefault()}
    >
      <div className="board-grid">
        {squares.map(cell => {
          const isLastMove = lastMove?.from === cell.sq || lastMove?.to === cell.sq;
          const isSelected = selectedSquare === cell.sq;
          const isFeedback = feedbackSquare?.square === cell.sq;
          const isLegalTarget = legalMovesForSelected.has(cell.sq);
          const isHiddenByDrag = dragState?.active && dragState.from === cell.sq;

          const classes = [
            'board-square',
            cell.isLight ? 'light' : 'dark',
            `preset-${preset}`,
            isLastMove ? 'last-move' : '',
            isSelected ? 'selected' : '',
            isFeedback ? `feedback-${feedbackSquare.tone}` : '',
          ]
            .filter(Boolean)
            .join(' ');

          return (
            <div key={cell.sq} className={classes} data-square={cell.sq}>
              {cell.rankLabel && <span className="board-coord-rank">{cell.rankLabel}</span>}
              {cell.fileLabel && <span className="board-coord-file">{cell.fileLabel}</span>}

              {isLegalTarget && !cell.piece && <span className="legal-dot" />}
              {isLegalTarget && cell.piece && <span className="legal-ring" />}

              {cell.piece && !isHiddenByDrag && (
                <PieceSvg piece={cell.piece} className="board-piece" />
              )}
            </div>
          );
        })}
      </div>

      {arrows.length > 0 && (
        <svg className="board-arrows-svg" viewBox="0 0 800 800" aria-hidden="true">
          {arrows.map((arrow, idx) => {
            const fromGrid = squareToGrid(arrow.from, orientation);
            const toGrid = squareToGrid(arrow.to, orientation);
            if (!fromGrid || !toGrid) return null;

            const x1 = (fromGrid.col + 0.5) * 100;
            const y1 = (fromGrid.row + 0.5) * 100;
            const x2 = (toGrid.col + 0.5) * 100;
            const y2 = (toGrid.row + 0.5) * 100;
            const dx = x2 - x1;
            const dy = y2 - y1;
            const len = Math.hypot(dx, dy);
            if (len < 10) return null;

            const ux = dx / len;
            const uy = dy / len;
            const startX = x1 + ux * 16;
            const startY = y1 + uy * 16;
            const headLen = 28;
            const headWidth = 17;
            const tipX = x2 - ux * 6;
            const tipY = y2 - uy * 6;
            const baseX = tipX - ux * headLen;
            const baseY = tipY - uy * headLen;
            const perpX = -uy * headWidth;
            const perpY = ux * headWidth;
            const strokeColor = arrowStrokeColor(arrow.color);

            return (
              <g key={`${arrow.from}-${arrow.to}-${arrow.color ?? 'brass'}-${idx}`}>
                <line
                  x1={startX}
                  y1={startY}
                  x2={baseX}
                  y2={baseY}
                  stroke={strokeColor}
                  strokeWidth="12"
                  strokeLinecap="round"
                />
                <polygon
                  points={`${tipX},${tipY} ${baseX + perpX},${baseY + perpY} ${baseX - perpX},${baseY - perpY}`}
                  fill={strokeColor}
                />
              </g>
            );
          })}
        </svg>
      )}

      {dragState?.active && (
        <div
          className="drag-ghost-piece"
          style={{
            left: dragState.x,
            top: dragState.y,
            width: dragState.sizePx,
            height: dragState.sizePx,
          }}
        >
          <PieceSvg piece={dragState.piece} style={{ width: '100%', height: '100%' }} />
        </div>
      )}

      {pendingPromotion && (
        <div className="promo-overlay" onClick={() => setPendingPromotion(null)}>
          <div className="promo-picker" onClick={e => e.stopPropagation()}>
            {PROMO_PIECES.map(promo => (
              <button
                key={promo}
                type="button"
                className="promo-choice"
                aria-label={`Promote to ${promo}`}
                onClick={() => {
                  const pending = pendingPromotion;
                  setPendingPromotion(null);
                  onMove?.({ from: pending.from, to: pending.to, promotion: promo });
                }}
              >
                <PieceSvg
                  piece={`${turn}${promo.toUpperCase()}` as PieceCode}
                  style={{ width: '100%', height: '100%' }}
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
