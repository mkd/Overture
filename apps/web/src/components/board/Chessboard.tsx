import { toFullFen, type Side } from '@overture/core';
import { Chess, type Move, type Square } from 'chess.js';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { BoardOverlayArrow, BoardPreset, PieceStyle } from '../../lib/types';
import { PieceSvg, type PieceCode } from './PieceSvg';

interface ChessboardProps {
  fen: string;
  orientation: Side;
  preset: BoardPreset;
  pieceStyle?: PieceStyle;
  interactive?: boolean;
  lastMove?: { from: string; to: string } | null;
  feedbackSquare?: { square: string; tone: 'sage' | 'brass' | 'crimson' } | null;
  lineCompleteSquare?: string | null;
  shakeSquare?: string | null;
  arrows?: BoardOverlayArrow[];
  onMove?: (move: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }) => void;
  onToggleArrow?: (arrow: { from: string; to: string }) => void;
}

interface GlideOffset {
  dx: number;
  dy: number;
  epoch: number;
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
      return 'rgba(95, 167, 119, 0.80)';
    case 'crimson':
      return 'rgba(201, 106, 106, 0.88)';
    case 'brass-muted':
      return 'rgba(201, 169, 110, 0.48)';
    case 'engine':
      return 'rgba(126, 168, 248, 0.82)';
    case 'brass':
    default:
      return 'rgba(201, 169, 110, 0.88)';
  }
}

function buildPieceMap(matrix: ReturnType<Chess['board']>): Map<string, PieceCode> {
  const map = new Map<string, PieceCode>();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = matrix[7 - r]?.[f];
      if (!cell) continue;
      const sq = `${FILES[f] ?? 'a'}${r + 1}`;
      map.set(sq, `${cell.color}${cell.type.toUpperCase()}` as PieceCode);
    }
  }
  return map;
}

function computeGlideOffsets(params: {
  prevMap: Map<string, PieceCode>;
  nextMap: Map<string, PieceCode>;
  orientation: Side;
  lastMove?: { from: string; to: string } | null;
  justDraggedMoveKey: string | null;
  epoch: number;
}): Map<string, GlideOffset> {
  const { prevMap, nextMap, orientation, lastMove, justDraggedMoveKey, epoch } = params;

  const vacated = new Map<string, PieceCode>();
  const appeared = new Map<string, PieceCode>();

  for (const [sq, piece] of prevMap) {
    if (nextMap.get(sq) !== piece) {
      vacated.set(sq, piece);
    }
  }
  for (const [sq, piece] of nextMap) {
    if (prevMap.get(sq) !== piece) {
      appeared.set(sq, piece);
    }
  }

  // Skip re-animating a piece the user physically dragged onto its destination
  if (lastMove && justDraggedMoveKey === `${lastMove.from}-${lastMove.to}`) {
    vacated.delete(lastMove.from);
    appeared.delete(lastMove.to);
  }

  const pairs: Array<{ from: string; to: string }> = [];

  if (lastMove && vacated.has(lastMove.from) && appeared.has(lastMove.to)) {
    pairs.push({ from: lastMove.from, to: lastMove.to });
    vacated.delete(lastMove.from);
    appeared.delete(lastMove.to);
  }

  for (const [toSq, piece] of appeared) {
    const toGrid = squareToGrid(toSq, orientation);
    if (!toGrid) continue;

    let bestFrom: string | null = null;
    let bestDist = Infinity;

    for (const [fromSq, fromPiece] of vacated) {
      if (fromPiece !== piece) continue;
      const fromGrid = squareToGrid(fromSq, orientation);
      if (!fromGrid) continue;
      const dist = Math.hypot(fromGrid.col - toGrid.col, fromGrid.row - toGrid.row);
      if (dist < bestDist) {
        bestDist = dist;
        bestFrom = fromSq;
      }
    }

    if (bestFrom) {
      pairs.push({ from: bestFrom, to: toSq });
      vacated.delete(bestFrom);
    }
  }

  const out = new Map<string, GlideOffset>();
  for (const pair of pairs) {
    const fg = squareToGrid(pair.from, orientation);
    const tg = squareToGrid(pair.to, orientation);
    if (!fg || !tg) continue;
    out.set(pair.to, {
      dx: fg.col - tg.col,
      dy: fg.row - tg.row,
      epoch,
    });
  }
  return out;
}

export function Chessboard({
  fen,
  orientation,
  preset,
  pieceStyle = 'classic',
  interactive = true,
  lastMove,
  feedbackSquare,
  lineCompleteSquare,
  shakeSquare,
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
  const justDraggedMoveRef = useRef<string | null>(null);

  const snapshotRef = useRef<{
    fen: string;
    orientation: Side;
    map: Map<string, PieceCode>;
    epoch: number;
  } | null>(null);
  const lastEpochBySqRef = useRef<Map<string, number>>(new Map());
  const [activeGlides, setActiveGlides] = useState<Map<string, GlideOffset>>(() => new Map());

  const game = useMemo(() => {
    try {
      return new Chess(toFullFen(fen));
    } catch {
      return new Chess();
    }
  }, [fen]);

  const boardMatrix = useMemo(() => game.board(), [game]);
  const pieceMap = useMemo(() => buildPieceMap(boardMatrix), [boardMatrix]);
  const turn = game.turn();

  useLayoutEffect(() => {
    const prev = snapshotRef.current;
    if (prev && prev.fen !== fen && prev.orientation === orientation) {
      const nextEpoch = prev.epoch + 1;
      const glides = computeGlideOffsets({
        prevMap: prev.map,
        nextMap: pieceMap,
        orientation,
        lastMove,
        justDraggedMoveKey: justDraggedMoveRef.current,
        epoch: nextEpoch,
      });
      snapshotRef.current = { fen, orientation, map: pieceMap, epoch: nextEpoch };
      justDraggedMoveRef.current = null;
      if (glides.size > 0) {
        for (const [sq, g] of glides) {
          lastEpochBySqRef.current.set(sq, g.epoch);
        }
        setActiveGlides(glides);
      } else {
        setActiveGlides(new Map());
      }
      return;
    }

    snapshotRef.current = {
      fen,
      orientation,
      map: pieceMap,
      epoch: prev?.epoch ?? 0,
    };
    justDraggedMoveRef.current = null;
    if (prev && prev.orientation !== orientation) {
      setActiveGlides(new Map());
    }
  }, [fen, orientation, pieceMap, lastMove]);

  useEffect(() => {
    if (activeGlides.size === 0) return;
    const id = setTimeout(() => {
      setActiveGlides(new Map());
    }, 230);
    return () => clearTimeout(id);
  }, [activeGlides]);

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

  const commitMove = (from: string, to: string, wasDragged = false) => {
    if (!interactive || !onMove) return;
    const candidates = game.moves({ square: from as Square, verbose: true }).filter(m => m.to === to);
    if (candidates.length === 0) return;

    const needsPromotion = candidates.some(m => Boolean(m.promotion));
    if (needsPromotion) {
      setPendingPromotion({ from, to });
      setSelectedSquare(null);
      return;
    }

    if (wasDragged) {
      justDraggedMoveRef.current = `${from}-${to}`;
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

    if (selectedSquare && legalMovesForSelected.has(sq)) {
      commitMove(selectedSquare, sq, false);
      return;
    }

    const piece = pieceMap.get(sq) ?? null;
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
        commitMove(current.from, target, true);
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
        const piece = pieceMap.get(sq) ?? null;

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
  }, [pieceMap, orientation]);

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
          const isLineComplete = lineCompleteSquare === cell.sq;
          const isShake = shakeSquare === cell.sq;
          const isLegalTarget = legalMovesForSelected.has(cell.sq);
          const isHiddenByDrag = dragState?.active && dragState.from === cell.sq;
          const glide = activeGlides.get(cell.sq);
          const pieceEpoch = lastEpochBySqRef.current.get(cell.sq) ?? 0;

          const classes = [
            'board-square',
            cell.isLight ? 'light' : 'dark',
            `preset-${preset}`,
            isLastMove ? 'last-move' : '',
            isSelected ? 'selected' : '',
            isFeedback ? `feedback-${feedbackSquare.tone}` : '',
            isLineComplete ? 'line-complete' : '',
            isShake ? 'shake' : '',
          ]
            .filter(Boolean)
            .join(' ');

          const glideStyle = glide
            ? ({
                '--glide-x': `${glide.dx * 100}%`,
                '--glide-y': `${glide.dy * 100}%`,
              } as CSSProperties)
            : undefined;

          return (
            <div key={cell.sq} className={classes} data-square={cell.sq}>
              {cell.rankLabel && <span className="board-coord-rank">{cell.rankLabel}</span>}
              {cell.fileLabel && <span className="board-coord-file">{cell.fileLabel}</span>}

              {isLegalTarget && !cell.piece && <span className="legal-dot" />}
              {isLegalTarget && cell.piece && <span className="legal-ring" />}

              {cell.piece && !isHiddenByDrag && (
                <div
                  key={`${cell.sq}-${cell.piece}-${pieceEpoch}`}
                  className={`board-piece ${glide ? 'piece-gliding' : ''}`}
                  style={glideStyle}
                >
                  <PieceSvg piece={cell.piece} pieceStyle={pieceStyle} />
                </div>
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
          <PieceSvg
            piece={dragState.piece}
            pieceStyle={pieceStyle}
            style={{ width: '100%', height: '100%' }}
          />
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
                  pieceStyle={pieceStyle}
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
