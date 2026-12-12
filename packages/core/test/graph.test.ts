import { describe, expect, test } from 'bun:test';
import {
  RepertoireGraph,
  START_CANONICAL_FEN,
  applyMove,
  createNewSrsCard,
  exportGraphToPgn,
  parsePgnToEdges,
  reviewSrsCard,
} from '../src';
import type { RepertoireMoveEdge, SrsCardRecord } from '../src';

describe('RepertoireGraph, PGN & transpositions', () => {
  test('unifies transpositions onto identical canonical FENs', () => {
    const pgn = `
      [Event "Queen's Gambit Transposition 1"]
      1. d4 Nf6 2. c4 e6 3. Nf3 *

      [Event "Queen's Gambit Transposition 2"]
      1. c4 e6 2. Nf3 Nf6 3. d4 *
    `;

    const parsed = parsePgnToEdges(pgn, 'rep_w');
    expect(parsed.warnings).toEqual([]);

    const graph = new RepertoireGraph({
      id: 'rep_w',
      name: 'QGD',
      side: 'white',
      startFen: parsed.startFen,
      moves: parsed.moves,
    });

    // Compute exact target position after 1.d4 Nf6 2.c4 e6 3.Nf3
    let fen = START_CANONICAL_FEN;
    for (const san of ['d4', 'Nf6', 'c4', 'e6', 'Nf3']) {
      fen = applyMove(fen, san)!.toFen;
    }

    const parents = graph.getTranspositionParents(fen);
    expect(parents.length).toBe(2);
    expect(parents.map(p => p.san).sort()).toEqual(['Nf3', 'd4']);
  });

  test('parses nested PGN variations, comments, NAGs and round-trips export', () => {
    const pgn = `
      [Event "Ruy Lopez"]
      1. e4 { King pawn } e5 2. Nf3 Nc6 3. Bb5! a6 (3... Nf6 $2 { Berlin }) 4. Ba4 *
    `;
    const parsed = parsePgnToEdges(pgn, 'rep_ruy');
    expect(parsed.warnings).toEqual([]);

    const graph = new RepertoireGraph({
      id: 'rep_ruy',
      name: 'Ruy Lopez',
      side: 'white',
      moves: parsed.moves,
    });

    const first = graph.getOutgoingMoves(START_CANONICAL_FEN)[0]!;
    expect(first.san).toBe('e4');
    expect(first.comment).toBe('King pawn');

    const exported = exportGraphToPgn(graph, { event: 'Ruy Lopez' });
    const reparsed = parsePgnToEdges(exported, 'rep_ruy_2');
    expect(reparsed.warnings).toEqual([]);
    expect(reparsed.moves.length).toBe(parsed.moves.length);
  });

  test('prevents infinite loops on cyclic edges during enumeration', () => {
    const e1 = applyMove(START_CANONICAL_FEN, 'Nf3')!;
    const e2 = applyMove(e1.toFen, 'Nf6')!;
    const e3 = applyMove(e2.toFen, 'Ng1')!;
    const e4 = applyMove(e3.toFen, 'Ng8')!; // Returns to START_CANONICAL_FEN

    const edges: RepertoireMoveEdge[] = [
      { id: '1', repertoireId: 'cyc', fromFen: e1.fromFen, uci: e1.uci, san: e1.san, toFen: e1.toFen, priority: 0 },
      { id: '2', repertoireId: 'cyc', fromFen: e2.fromFen, uci: e2.uci, san: e2.san, toFen: e2.toFen, priority: 0 },
      { id: '3', repertoireId: 'cyc', fromFen: e3.fromFen, uci: e3.uci, san: e3.san, toFen: e3.toFen, priority: 0 },
      { id: '4', repertoireId: 'cyc', fromFen: e4.fromFen, uci: e4.uci, san: e4.san, toFen: e4.toFen, priority: 0 },
    ];

    const graph = new RepertoireGraph({
      id: 'cyc',
      name: 'Cycle Guard',
      side: 'white',
      moves: edges,
    });

    const lines = graph.enumerateLeafLines();
    expect(lines.length).toBe(1);
    expect(lines[0]!.length).toBe(3); // Stops before revisiting START_CANONICAL_FEN
    expect(graph.findShortestPathToFen(e2.toFen)?.length).toBe(2);
  });

  test('computeMetrics counts only player moves and requires 100% mastered line for linesMemorized', () => {
    const pgn = '1. e4 e5 2. Nf3 Nc6 (2... d6 3. d4) 3. Bb5 *';
    const parsed = parsePgnToEdges(pgn, 'rep_m');
    const graph = new RepertoireGraph({
      id: 'rep_m',
      name: 'Spanish / Philidor',
      side: 'white',
      moves: parsed.moves,
    });

    const playerEdges = graph.getAllPlayerEdges();
    // White moves: 1.e4, 2.Nf3, 3.Bb5, 3.d4 => 4 moves
    expect(playerEdges.length).toBe(4);

    const now = new Date('2026-06-01T12:00:00.000Z');
    const lines = graph.enumerateLeafLines();
    expect(lines.length).toBe(2);

    // Master e4, Nf3, and d4 (so the Philidor line 1.e4 e5 2.Nf3 d6 3.d4 is 100% mastered,
    // while Ruy Lopez line missing 3.Bb5 mastery is NOT memorized)
    const makeMasteredCard = (edge: RepertoireMoveEdge): SrsCardRecord => {
      const c = createNewSrsCard({
        id: `card_${edge.id}`,
        repertoireId: 'rep_m',
        fromFen: edge.fromFen,
        targetUci: edge.uci,
        now,
      });
      // Advance through learning + review so stability >= 7 and state === 'review'
      let reviewed = reviewSrsCard(c, 4, now).card; // Easy
      reviewed = reviewSrsCard(reviewed, 4, new Date(reviewed.dueAt)).card;
      return {
        ...reviewed,
        state: 'review',
        stability: 12,
        dueAt: new Date(now.getTime() + 10 * 86400_000).toISOString(),
      };
    };

    const cards: SrsCardRecord[] = playerEdges.map(edge => {
      if (edge.san === 'Bb5') {
        return createNewSrsCard({
          id: `card_${edge.id}`,
          repertoireId: 'rep_m',
          fromFen: edge.fromFen,
          targetUci: edge.uci,
          now,
        });
      }
      return makeMasteredCard(edge);
    });

    const metrics = graph.computeMetrics(cards, now, 7);
    expect(metrics.totalPlayerMoves).toBe(4);
    expect(metrics.movesDue).toBe(1);
    expect(metrics.newMoves).toBe(1);
    expect(metrics.positionsMastered).toBe(3);
    expect(metrics.linesTotal).toBe(2);
    expect(metrics.linesMemorized).toBe(1);
  });
});
