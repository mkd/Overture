import { describe, expect, test } from 'bun:test';
import {
  START_CANONICAL_FEN,
  START_FEN,
  applyMove,
  isPlayerTurn,
  sideToMove,
  toCanonicalFen,
  toFullFen,
} from '../src';

describe('canonical FEN & move application', () => {
  test('toCanonicalFen strips clocks and is idempotent', () => {
    const canon = toCanonicalFen(START_FEN);
    expect(canon).toBe(START_CANONICAL_FEN);
    expect(toCanonicalFen(canon)).toBe(START_CANONICAL_FEN);

    const lateClock = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 4 12';
    const zeroClock = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(toCanonicalFen(lateClock)).toBe(toCanonicalFen(zeroClock));
  });

  test('strips phantom en-passant squares while preserving legal en-passant', () => {
    // 1. e4 sets e3 EP in raw FEN, but no black pawn can capture e.p.
    const afterE4 = applyMove(START_CANONICAL_FEN, 'e4');
    expect(afterE4).not.toBeNull();
    expect(afterE4?.toFen.endsWith(' -')).toBe(true);

    // Position with Black pawn on d4; White plays c4 -> dxc3 e.p. IS legal
    const beforeC4 = toCanonicalFen('rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3');
    const afterC4 = applyMove(beforeC4, 'c4');
    expect(afterC4?.toFen.endsWith(' c3')).toBe(true);

    // If Black pawn on d4 is pinned vertically to King on e8 by Queen on e1? Put White Q on d1, Black K on d8 -> d4 pawn is pinned on d-file so dxc3 is illegal!
    const pinnedBeforeC4 = toCanonicalFen('3k4/8/8/8/3p4/8/2P5/3Q2K1 w - - 0 1');
    const pinnedAfterC4 = applyMove(pinnedBeforeC4, 'c4');
    expect(pinnedAfterC4?.toFen.endsWith(' -')).toBe(true);
  });

  test('toFullFen expands 4-field FEN and rejects invalid FEN', () => {
    expect(toFullFen(START_CANONICAL_FEN)).toBe(START_FEN);
    expect(() => toFullFen('invalid fen')).toThrow();
  });

  test('sideToMove and isPlayerTurn identify active side', () => {
    expect(sideToMove(START_CANONICAL_FEN)).toBe('white');
    expect(isPlayerTurn(START_CANONICAL_FEN, 'white')).toBe(true);
    expect(isPlayerTurn(START_CANONICAL_FEN, 'black')).toBe(false);

    const afterE4 = applyMove(START_CANONICAL_FEN, 'e4')!;
    expect(sideToMove(afterE4.toFen)).toBe('black');
    expect(isPlayerTurn(afterE4.toFen, 'black')).toBe(true);
  });

  test('applyMove accepts SAN, UCI, and promotion moves, and rejects illegal moves', () => {
    const uciMove = applyMove(START_CANONICAL_FEN, 'e2e4');
    const sanMove = applyMove(START_CANONICAL_FEN, 'e4');
    expect(uciMove).toEqual(sanMove);
    expect(uciMove?.uci).toBe('e2e4');
    expect(uciMove?.san).toBe('e4');

    const promoFen = toCanonicalFen('k7/4P3/8/8/8/8/8/4K3 w - - 0 1');
    const promo = applyMove(promoFen, 'e7e8q');
    expect(promo?.san).toBe('e8=Q+');
    expect(promo?.uci).toBe('e7e8q');

    expect(applyMove(START_CANONICAL_FEN, 'e5')).toBeNull();
    expect(applyMove(START_CANONICAL_FEN, 'e2e5')).toBeNull();
  });
});
