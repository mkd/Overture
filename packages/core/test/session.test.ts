import { describe, expect, test } from 'bun:test';
import {
  RepertoireGraph,
  START_CANONICAL_FEN,
  applyMove,
  buildDrillSession,
  createNewSrsCard,
  estimateTargetReps,
  evaluateDrillAttempt,
  parsePgnToEdges,
} from '../src';
import type { SrsCardRecord } from '../src';

describe('Drill session builder & 1-to-3 move chaining', () => {
  test('estimateTargetReps matches 5/10/15 minute presets', () => {
    expect(estimateTargetReps(5)).toBe(18);
    expect(estimateTargetReps(10)).toBe(36);
    expect(estimateTargetReps(15)).toBe(54);
  });

  test('chains connected due moves up to a strict 3-move maximum', () => {
    // 5 White moves: 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O Be7
    const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *';
    const parsed = parsePgnToEdges(pgn, 'rep_s');
    const graph = new RepertoireGraph({
      id: 'rep_s',
      name: 'Spanish 5 moves',
      side: 'white',
      moves: parsed.moves,
    });

    const now = new Date('2026-06-01T08:00:00.000Z');
    const playerEdges = graph.getAllPlayerEdges();
    expect(playerEdges.length).toBe(5);

    const cards: SrsCardRecord[] = playerEdges.map((edge, idx) =>
      createNewSrsCard({
        id: `c_${idx}`,
        repertoireId: 'rep_s',
        fromFen: edge.fromFen,
        targetUci: edge.uci,
        now,
      })
    );

    const sequences = buildDrillSession({
      graph,
      cards,
      now,
      durationMinutes: 10,
      maxChainLength: 3,
      leadInPlies: 2,
    });

    // Expect 2 sequences: first of length 3 (1.e4, 2.Nf3, 3.Bb5), second of length 2 (4.Ba4, 5.O-O)
    expect(sequences.length).toBe(2);
    expect(sequences[0]!.steps.length).toBe(3);
    expect(sequences[0]!.steps.map(s => s.targetSan)).toEqual(['e4', 'Nf3', 'Bb5']);
    expect(sequences[0]!.steps[1]!.opponentReplyBefore?.san).toBe('e5');
    expect(sequences[0]!.steps[2]!.opponentReplyBefore?.san).toBe('Nc6');

    expect(sequences[1]!.steps.length).toBe(2);
    expect(sequences[1]!.steps.map(s => s.targetSan)).toEqual(['Ba4', 'O-O']);
    // Lead-in before 4.Ba4 should be 3.Bb5 a6 (2 plies)
    expect(sequences[1]!.leadInMoves.map(m => m.san)).toEqual(['Bb5', 'a6']);
  });

  test('supports starting from a mid-opening chapter ply and isolated single moves', () => {
    const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 (3... Nf6 4. O-O Nxe4) 4. Ba4 Nf6 *';
    const parsed = parsePgnToEdges(pgn, 'rep_chap');
    expect(parsed.warnings).toEqual([]);
    const graph = new RepertoireGraph({
      id: 'rep_chap',
      name: 'Spanish Branches',
      side: 'white',
      moves: parsed.moves,
    });

    const now = new Date('2026-06-01T08:00:00.000Z');
    const cards = graph.getAllPlayerEdges().map((edge, idx) =>
      createNewSrsCard({
        id: `c_${idx}`,
        repertoireId: 'rep_chap',
        fromFen: edge.fromFen,
        targetUci: edge.uci,
        now,
      })
    );

    // Chapter starts after 1.e4 e5 2.Nf3 Nc6 3.Bb5 Nf6 (Berlin tabiya)
    let berlinFen = START_CANONICAL_FEN;
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6']) {
      berlinFen = applyMove(berlinFen, san)!.toFen;
    }

    const chapterSeqs = buildDrillSession({
      graph,
      cards,
      now,
      chapterEntryFen: berlinFen,
      maxChainLength: 1,
      leadInPlies: 2,
    });

    expect(chapterSeqs.length).toBe(1);
    expect(chapterSeqs[0]!.steps.length).toBe(1);
    expect(chapterSeqs[0]!.steps[0]!.targetSan).toBe('O-O');
    expect(chapterSeqs[0]!.leadInMoves).toEqual([]); // Entry position IS the chapter root
  });

  test('evaluateDrillAttempt distinguishes correct, alternate repertoire move, and wrong move', () => {
    const pgn = '1. e4 (1. d4) *';
    const parsed = parsePgnToEdges(pgn, 'rep_alt');
    const graph = new RepertoireGraph({
      id: 'rep_alt',
      name: 'Dual First Move',
      side: 'white',
      moves: parsed.moves,
    });

    const now = new Date('2026-06-01T08:00:00.000Z');
    const e4Edge = graph.getEdge(START_CANONICAL_FEN, 'e2e4')!;
    const cards: SrsCardRecord[] = [
      createNewSrsCard({
        id: 'c_e4',
        repertoireId: 'rep_alt',
        fromFen: e4Edge.fromFen,
        targetUci: e4Edge.uci,
        now,
      }),
    ];

    const sequences = buildDrillSession({ graph, cards, now });
    const step = sequences[0]!.steps[0]!;

    expect(evaluateDrillAttempt(step, 'e2e4')).toBe('correct');
    expect(evaluateDrillAttempt(step, 'd2d4')).toBe('alternate');
    expect(evaluateDrillAttempt(step, 'c2c4')).toBe('wrong');
  });
});
