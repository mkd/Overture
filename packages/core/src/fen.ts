import { Chess } from 'chess.js';
import type { CanonicalFen, PlayedMoveInfo, Side } from './types';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const START_CANONICAL_FEN: CanonicalFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/i;

/**
 * Normalizes a 4-field canonical FEN or 6-field full FEN into a 6-field FEN suitable for chess.js.
 */
export function toFullFen(fen: string, halfmove = 0, fullmove = 1): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length === 4) {
    return `${parts.join(' ')} ${halfmove} ${fullmove}`;
  }
  if (parts.length === 6) {
    return parts.join(' ');
  }
  throw new Error(`Invalid FEN: expected 4 or 6 fields, received ${parts.length} ("${fen}")`);
}

/**
 * Produces a 4-field canonical FEN (`<board> <turn> <castling> <ep_if_legal>`),
 * stripping move clocks and phantom en-passant targets to unify transpositions.
 */
export function toCanonicalFen(fen: string): CanonicalFen {
  const game = new Chess(toFullFen(fen));
  const parts = game.fen().split(' ');
  const board = parts[0];
  const turn = parts[1];
  const castling = parts[2];
  let ep = parts[3];

  if (!board || !turn || !castling || !ep) {
    throw new Error(`Unexpected FEN format from chess.js: "${game.fen()}"`);
  }

  if (ep !== '-') {
    const hasLegalEnPassant = game.moves({ verbose: true }).some(move => move.isEnPassant());
    if (!hasLegalEnPassant) {
      ep = '-';
    }
  }

  return `${board} ${turn} ${castling} ${ep}`;
}

export function sideToMove(fen: string): Side {
  const parts = fen.trim().split(/\s+/);
  const turn = parts[1];
  if (turn === 'w') return 'white';
  if (turn === 'b') return 'black';
  throw new Error(`Invalid side to move in FEN: "${fen}"`);
}

export function isPlayerTurn(fen: string, repertoireSide: Side): boolean {
  return sideToMove(fen) === repertoireSide;
}

/**
 * Validates and applies a SAN or UCI move (or `{ from, to, promotion }` object)
 * to any canonical or full FEN, returning normalized canonical FENs and UCI/SAN notation.
 */
export function applyMove(
  fen: string,
  moveInput: string | { from: string; to: string; promotion?: string }
): PlayedMoveInfo | null {
  try {
    const fromFen = toCanonicalFen(fen);
    const game = new Chess(toFullFen(fromFen));

    const normalizedInput =
      typeof moveInput === 'string' && UCI_MOVE_RE.test(moveInput.trim())
        ? (() => {
            const raw = moveInput.trim().toLowerCase();
            return {
              from: raw.slice(0, 2),
              to: raw.slice(2, 4),
              promotion: raw[4] as 'q' | 'r' | 'b' | 'n' | undefined,
            };
          })()
        : moveInput;

    const move = game.move(normalizedInput);
    if (!move) return null;

    return {
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      san: move.san,
      fromFen,
      toFen: toCanonicalFen(game.fen()),
    };
  } catch {
    return null;
  }
}
