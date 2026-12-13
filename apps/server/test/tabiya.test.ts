import { parsePgnToEdges, START_CANONICAL_FEN } from '@overture/core';
import { describe, expect, test } from 'bun:test';
import { computePgnEntryPosition } from '../src/repertoires/tabiya';

describe('computePgnEntryPosition', () => {
  test('computes Najdorf defining tabiya after 5...a6 (ply 10)', () => {
    const parsed = parsePgnToEdges(
      `[Event "Sicilian Najdorf"]

1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6
6. Be3 (6. Bg5 e6 7. f4 Be7 8. Qf3 h6) 6... e5 7. Nb3 Be6 8. f3 Be7 *`,
      'rep-najdorf'
    );
    const entry = computePgnEntryPosition(parsed.startFen, parsed.moves);
    expect(entry.entryPly).toBe(10);
    expect(entry.entryMovesUci.at(-1)).toBe('a7a6');
    expect(entry.entryFen).not.toBe(START_CANONICAL_FEN);
  });

  test('computes Ruy Lopez entry after 3.Bb5 (ply 5)', () => {
    const parsed = parsePgnToEdges(
      `[Event "Ruy Lopez"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6
(3... Nf6 4. O-O Nxe4) 4. Ba4 Nf6 *`,
      'rep-ruy'
    );
    const entry = computePgnEntryPosition(parsed.startFen, parsed.moves);
    expect(entry.entryPly).toBe(5);
    expect(entry.entryMovesUci.at(-1)).toBe('f1b5');
  });

  test('computes Italian Game entry after 3.Bc4 (ply 5)', () => {
    const parsed = parsePgnToEdges(
      `[Event "Italian Game"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5
(3... Nf6 4. d3 Bc5) 4. c3 Nf6 *`,
      'rep-italian'
    );
    const entry = computePgnEntryPosition(parsed.startFen, parsed.moves);
    expect(entry.entryPly).toBe(5);
    expect(entry.entryMovesUci.at(-1)).toBe('f1c4');
  });

  test("computes Queen's Gambit Declined entry after 3...Nf6 (ply 6)", () => {
    const parsed = parsePgnToEdges(
      `[Event "QGD"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7
(4. cxd5 exd5 5. Bg5 c6) *`,
      'rep-qgd'
    );
    const entry = computePgnEntryPosition(parsed.startFen, parsed.moves);
    expect(entry.entryPly).toBe(6);
    expect(entry.entryMovesUci.at(-1)).toBe('g8f6');
  });

  test('caps unbranched single-line PGN imports at ply 6', () => {
    const parsed = parsePgnToEdges(
      `1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 *`,
      'rep-linear'
    );
    const entry = computePgnEntryPosition(parsed.startFen, parsed.moves);
    expect(entry.entryPly).toBe(6);
    expect(entry.entryMovesUci).toEqual([
      'e2e4',
      'e7e5',
      'g1f3',
      'b8c6',
      'f1c4',
      'f8c5',
    ]);
  });
});
