import Foundation
import Testing
@testable import OvertureCore

@Suite("OvertureCore Chess, Graph, FSRS-6 & Session Parity")
struct OvertureCoreTests {
    @Test("Canonical FEN strips clocks and phantom en passant while preserving legal en passant")
    func canonicalFenAndEnPassant() throws {
        // After 1. e4, Black has no pawn on d4/f4 -> phantom e3 stripped
        let afterE4 = applyMove(fen: START_CANONICAL_FEN, move: "e4")
        #expect(afterE4 != nil)
        #expect(afterE4?.toFen == "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -")
        #expect(afterE4?.uci == "e2e4")
        #expect(afterE4?.san == "e4")

        // Legal en passant preserved: 1. e4 a6 2. e5 d5 -> White pawn on e5 can legally capture d6
        var fen = START_CANONICAL_FEN
        for san in ["e4", "a6", "e5", "d5"] {
            fen = applyMove(fen: fen, move: san)!.toFen
        }
        #expect(fen.hasSuffix(" d6"))
        let epCapture = applyMove(fen: fen, move: "exd6")
        #expect(epCapture?.uci == "e5d6")

        // Horizontal discovered-check pin forbids en passant:
        // White Ka5, Pd5; Black Kb8, Qh5 (actually let's put Ra5 vs Kc5+Pc5? Simpler: White Ka5 Pd5, Black Qh5? Wait: Ka5 Pd5, Black Qh5 or Rh5 + pd5/pc5)
        // Rank 5: Ka5, Pe5, pd5, rh5 (White King on a5, White pawn on e5, Black rook on h5; Black plays ...d7-d5; White cannot capture exd6 e.p. because Ke5-h5 horizontal check!)
        let pinnedEp = try toCanonicalFen("4k3/8/8/K2pP2r/8/8/8/8 w - d6 0 1")
        #expect(pinnedEp.hasSuffix(" -"))
    }

    @Test("Castling, promotions, and SAN disambiguation work identically")
    func castlingPromotionDisambiguation() throws {
        // Promotion UCI & SAN
        let promo = applyMove(fen: "4k3/P7/8/8/8/8/8/4K3 w - -", move: "a7a8q")
        #expect(promo?.san == "a8=Q+")
        #expect(promo?.uci == "a7a8q")

        // Castling & rook capture stripping castling right
        let pos = ChessPosition(fen: "r3k2r/8/8/8/8/8/8/R3K2R w KQkq -")!
        let castle = pos.apply("O-O")
        #expect(castle?.info.uci == "e1g1")
        #expect(castle?.info.san == "O-O")
        #expect(castle?.info.toFen == "r3k2r/8/8/8/8/8/8/R4RK1 b kq -")

        // Rook captured on h8 removes black kingside castling
        let captureRook = applyMove(fen: "r3k2r/8/8/8/8/8/8/4K2R w Kkq -", move: "Rxh8+")
        #expect(captureRook?.toFen == "r3k2R/8/8/8/8/8/8/4K3 b q -")

        // Knight file disambiguation (Nb1->d2 vs Nf3->d2? Nf3->d2, Nb1->d2 share d2!)
        let disambig = applyMove(fen: "4k3/8/8/8/8/5N2/8/1N2K3 w - -", move: "Nbd2")
        #expect(disambig?.uci == "b1d2")
        #expect(disambig?.san == "Nbd2")
    }

    @Test("RepertoireGraph merges transpositions, parses nested PGN, finds gaps, and computes Lines Memorized")
    func graphPgnGapsAndMetrics() {
        let pgn = """
        [Event "Queen's Gambit Transposition"]

        1. d4 Nf6 2. c4 e6 3. Nf3 { Mainline } (3. Nc3 Bb4) 3... d5 *

        [Event "Reti Move Order"]

        1. c4 e6 2. Nf3 Nf6 3. d4 d5 *
        """
        let parsed = parsePgnToEdges(pgn: pgn, repertoireId: "rep-1")
        #expect(parsed.warnings.isEmpty)
        let graph = RepertoireGraph(
            RepertoireGraphData(id: "rep-1", name: "White 1.d4", side: .white, moves: parsed.moves)
        )

        // Position after 1. d4 Nf6 2. c4 e6 3. Nf3 equals 1. c4 e6 2. Nf3 Nf6 3. d4
        let afterPathA = applyMove(fen: applyMove(fen: applyMove(fen: applyMove(fen: applyMove(fen: START_CANONICAL_FEN, move: "d4")!.toFen, move: "Nf6")!.toFen, move: "c4")!.toFen, move: "e6")!.toFen, move: "Nf3")!.toFen
        let parents = graph.getTranspositionParents(afterPathA)
        #expect(parents.count == 2)

        // Export & roundtrip
        let exported = exportGraphToPgn(graph)
        #expect(exported.contains("Mainline"))
        let reparsed = parsePgnToEdges(pgn: exported, repertoireId: "rep-2")
        #expect(reparsed.warnings.isEmpty)
        #expect(reparsed.moves.count == graph.moves.count)

        // Metrics + linesMemorized
        let scheduler = FSRSScheduler()
        let now = Date()
        let cards = graph.getAllPlayerEdges().map { edge -> SrsCardRecord in
            var card = scheduler.createNewCard(id: "c_\(edge.id)", repertoireId: "rep-1", fromFen: edge.fromFen, targetUci: edge.uci, now: now)
            card.state = .review
            card.stability = 14.0
            card.difficulty = 3.0
            card.dueAt = FSRSDateCoding.format(now.addingTimeInterval(86400 * 5))
            return card
        }
        let metrics = graph.computeMetrics(cards: cards, now: now)
        #expect(metrics.movesDue == 0)
        #expect(metrics.positionsMastered == metrics.totalPlayerMoves)
        #expect(metrics.linesTotal > 0)
        #expect(metrics.linesMemorized == metrics.linesTotal)

        // Find Gap after 1.d4 Nf6 2.c4 e6 3.Nf3 d5 (White to move, no outgoing move)
        let afterD5 = applyMove(fen: afterPathA, move: "d5")!.toFen
        let gap = graph.findFirstGap()
        #expect(gap?.gapFen == afterD5)
    }

    @Test("FSRS-6 matches ts-fsrs reference outputs within 1e-6 across ratings and lapses")
    func fsrs6ExactParity() throws {
        let scheduler = FSRSScheduler()
        let t0 = FSRSDateCoding.parse("2026-12-01T12:00:00.000Z")!
        let c0 = scheduler.createNewCard(
            id: "c1",
            repertoireId: "r1",
            fromFen: START_CANONICAL_FEN,
            targetUci: "e2e4",
            now: t0
        )

        // New -> Good
        let r1 = scheduler.review(c0, rating: .good, now: t0)
        #expect(r1.card.state == .learning)
        #expect(abs(r1.card.stability - 2.3065) < 1e-6)
        #expect(abs(r1.card.difficulty - 2.11810397) < 1e-6)
        #expect(r1.card.learningSteps == 1)
        #expect(r1.card.scheduledDays == 0)
        #expect(r1.card.dueAt == "2026-12-01T12:10:00.000Z")

        // Learning step 1 -> Good (graduates to Review, 2 days)
        let t1 = FSRSDateCoding.parse(r1.card.dueAt)!
        let r2 = scheduler.review(r1.card, rating: .good, now: t1)
        #expect(r2.card.state == .review)
        #expect(abs(r2.card.stability - 2.3065) < 1e-6)
        #expect(abs(r2.card.difficulty - 2.11121424) < 1e-6)
        #expect(r2.card.scheduledDays == 2)
        #expect(r2.card.dueAt == "2026-12-03T12:10:00.000Z")

        // Review -> Good at due
        let t2 = FSRSDateCoding.parse(r2.card.dueAt)!
        let r3 = scheduler.review(r2.card, rating: .good, now: t2)
        #expect(r3.card.state == .review)
        #expect(abs(r3.card.stability - 10.97104786) < 1e-5)
        #expect(abs(r3.card.difficulty - 2.1043314) < 1e-5)
        #expect(r3.card.scheduledDays == 11)
        #expect(r3.card.dueAt == "2026-12-14T12:10:00.000Z")

        // Review -> Hard / Easy at due
        let rHard = scheduler.review(r2.card, rating: .hard, now: t2)
        #expect(abs(rHard.card.stability - 7.51735908) < 1e-5)
        #expect(rHard.card.scheduledDays == 8)

        let rEasy = scheduler.review(r2.card, rating: .easy, now: t2)
        #expect(abs(rEasy.card.stability - 18.53433169) < 1e-5)
        #expect(rEasy.card.scheduledDays == 19)

        // New -> Again / Hard / Easy
        let rNewAgain = scheduler.review(c0, rating: .again, now: t0)
        #expect(rNewAgain.card.dueAt == "2026-12-01T12:01:00.000Z")
        #expect(abs(rNewAgain.card.stability - 0.212) < 1e-6)

        let rNewHard = scheduler.review(c0, rating: .hard, now: t0)
        #expect(rNewHard.card.dueAt == "2026-12-01T12:05:30.000Z")

        let rNewEasy = scheduler.review(c0, rating: .easy, now: t0)
        #expect(rNewEasy.card.state == .review)
        #expect(rNewEasy.card.scheduledDays == 8)
        #expect(rNewEasy.card.dueAt == "2026-12-09T12:00:00.000Z")

        // Review lapse (+5 days after due)
        let tLate = FSRSDateCoding.parse("2026-12-08T12:10:00.000Z")!
        let rLapse = scheduler.review(r2.card, rating: .again, now: tLate)
        #expect(rLapse.card.state == .relearning)
        #expect(rLapse.card.lapses == 1)
        #expect(abs(rLapse.card.stability - 0.71799639) < 1e-5)
        #expect(rLapse.card.dueAt == "2026-12-08T12:20:00.000Z")

        // Relearn -> Good
        let rRelGood = scheduler.review(rLapse.card, rating: .good, now: FSRSDateCoding.parse(rLapse.card.dueAt)!)
        #expect(rRelGood.card.state == .review)
        #expect(rRelGood.card.scheduledDays == 1)
        #expect(abs(rRelGood.card.stability - 0.7710394) < 1e-5)

        // Relearn -> Again
        let rRelAgain = scheduler.review(rLapse.card, rating: .again, now: FSRSDateCoding.parse(rLapse.card.dueAt)!)
        #expect(rRelAgain.card.state == .relearning)
        #expect(abs(rRelAgain.card.stability - 0.26053559) < 1e-5)
    }

    @Test("Drill session builder chains 1-3 due moves and handles alternate repertoire moves")
    func drillSessionChainingAndAlternates() {
        let pgn = """
        [Event "Ruy Lopez"]
        1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O *
        """
        let parsed = parsePgnToEdges(pgn: pgn, repertoireId: "rep-ruy")
        let graph = RepertoireGraph(RepertoireGraphData(id: "rep-ruy", name: "Ruy", side: .white, moves: parsed.moves))
        let scheduler = FSRSScheduler()
        let now = Date()

        let cards = graph.getAllPlayerEdges().map { edge in
            scheduler.createNewCard(
                id: "card_\(edge.san)",
                repertoireId: "rep-ruy",
                fromFen: edge.fromFen,
                targetUci: edge.uci,
                now: now.addingTimeInterval(-60)
            )
        }

        let seqs = buildDrillSession(graph: graph, cards: cards, now: now, durationMinutes: .ten, maxChainLength: 3)
        #expect(!seqs.isEmpty)
        #expect(seqs[0].steps.count == 3)
        #expect(seqs[0].steps[0].targetSan == "e4")
        #expect(seqs[0].steps[1].opponentReplyBefore?.san == "e5")
        #expect(seqs[0].steps[1].targetSan == "Nf3")
        #expect(seqs[0].steps[2].targetSan == "Bb5")

        let altStep = DrillStep(
            cardId: "c",
            fromFen: START_CANONICAL_FEN,
            targetUci: "e2e4",
            targetSan: "e4",
            acceptableUcis: ["e2e4", "d2d4"]
        )
        #expect(evaluateDrillAttempt(step: altStep, playedUci: "e2e4") == .correct)
        #expect(evaluateDrillAttempt(step: altStep, playedUci: "d2d4") == .alternate)
        #expect(evaluateDrillAttempt(step: altStep, playedUci: "c2c4") == .wrong)
    }
}
