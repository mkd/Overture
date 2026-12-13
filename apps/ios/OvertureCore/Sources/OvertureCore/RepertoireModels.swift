import Foundation

public enum ArrowColor: String, Codable, Sendable, Hashable {
    case brass
    case sage
    case crimson
}

public struct BoardArrow: Codable, Hashable, Sendable {
    public let from: String
    public let to: String
    public let color: ArrowColor?

    public init(from: String, to: String, color: ArrowColor? = nil) {
        self.from = from
        self.to = to
        self.color = color
    }
}

public struct RepertoireMoveEdge: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var repertoireId: String
    public var fromFen: String
    public var uci: String
    public var san: String
    public var toFen: String
    public var priority: Int
    public var comment: String?
    public var nags: [Int]?
    public var arrows: [BoardArrow]?

    public init(
        id: String,
        repertoireId: String,
        fromFen: String,
        uci: String,
        san: String,
        toFen: String,
        priority: Int,
        comment: String? = nil,
        nags: [Int]? = nil,
        arrows: [BoardArrow]? = nil
    ) {
        self.id = id
        self.repertoireId = repertoireId
        self.fromFen = fromFen
        self.uci = uci
        self.san = san
        self.toFen = toFen
        self.priority = priority
        self.comment = comment
        self.nags = nags
        self.arrows = arrows
    }
}

public struct RepertoireChapter: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var repertoireId: String
    public var name: String
    public var entryFen: String
    public var entryMovesUci: [String]
    public var entryPly: Int

    public init(
        id: String,
        repertoireId: String,
        name: String,
        entryFen: String,
        entryMovesUci: [String],
        entryPly: Int
    ) {
        self.id = id
        self.repertoireId = repertoireId
        self.name = name
        self.entryFen = entryFen
        self.entryMovesUci = entryMovesUci
        self.entryPly = entryPly
    }
}

public struct RepertoireGraphData: Sendable {
    public var id: String
    public var name: String
    public var side: Side
    public var startFen: String?
    public var moves: [RepertoireMoveEdge]
    public var chapters: [RepertoireChapter]

    public init(
        id: String,
        name: String,
        side: Side,
        startFen: String? = nil,
        moves: [RepertoireMoveEdge],
        chapters: [RepertoireChapter] = []
    ) {
        self.id = id
        self.name = name
        self.side = side
        self.startFen = startFen
        self.moves = moves
        self.chapters = chapters
    }
}

public enum SrsState: String, Codable, Sendable, Hashable {
    case new
    case learning
    case review
    case relearning
}

public enum SrsRating: Int, Codable, Sendable, Hashable {
    case again = 1
    case hard = 2
    case good = 3
    case easy = 4
}

public struct SrsCardRecord: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var repertoireId: String
    public var fromFen: String
    public var targetUci: String
    public var state: SrsState
    public var stability: Double
    public var difficulty: Double
    public var elapsedDays: Double
    public var scheduledDays: Double
    public var reps: Int
    public var lapses: Int
    public var learningSteps: Int
    public var dueAt: String
    public var lastReviewedAt: String?

    public init(
        id: String,
        repertoireId: String,
        fromFen: String,
        targetUci: String,
        state: SrsState,
        stability: Double,
        difficulty: Double,
        elapsedDays: Double,
        scheduledDays: Double,
        reps: Int,
        lapses: Int,
        learningSteps: Int,
        dueAt: String,
        lastReviewedAt: String?
    ) {
        self.id = id
        self.repertoireId = repertoireId
        self.fromFen = fromFen
        self.targetUci = targetUci
        self.state = state
        self.stability = stability
        self.difficulty = difficulty
        self.elapsedDays = elapsedDays
        self.scheduledDays = scheduledDays
        self.reps = reps
        self.lapses = lapses
        self.learningSteps = learningSteps
        self.dueAt = dueAt
        self.lastReviewedAt = lastReviewedAt
    }
}

public enum SessionDurationMinutes: Int, Codable, Sendable, Hashable, CaseIterable {
    case five = 5
    case ten = 10
    case fifteen = 15

    public var label: String {
        "\(rawValue) min"
    }
}

public struct DrillStep: Codable, Hashable, Sendable {
    public var cardId: String
    public var fromFen: String
    public var targetUci: String
    public var targetSan: String
    public var acceptableUcis: [String]
    public var opponentReplyBefore: PlayedMoveInfo?

    public init(
        cardId: String,
        fromFen: String,
        targetUci: String,
        targetSan: String,
        acceptableUcis: [String],
        opponentReplyBefore: PlayedMoveInfo? = nil
    ) {
        self.cardId = cardId
        self.fromFen = fromFen
        self.targetUci = targetUci
        self.targetSan = targetSan
        self.acceptableUcis = acceptableUcis
        self.opponentReplyBefore = opponentReplyBefore
    }
}

public struct DrillSequence: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var repertoireId: String
    public var side: Side
    public var startFen: String
    public var leadInMoves: [PlayedMoveInfo]
    public var steps: [DrillStep]

    public init(
        id: String,
        repertoireId: String,
        side: Side,
        startFen: String,
        leadInMoves: [PlayedMoveInfo],
        steps: [DrillStep]
    ) {
        self.id = id
        self.repertoireId = repertoireId
        self.side = side
        self.startFen = startFen
        self.leadInMoves = leadInMoves
        self.steps = steps
    }
}

public enum DrillAttemptOutcome: String, Sendable {
    case correct
    case alternate
    case wrong
}

public struct RepertoireMetrics: Codable, Hashable, Sendable {
    public var totalPlayerMoves: Int
    public var movesDue: Int
    public var newMoves: Int
    public var positionsMastered: Int
    public var linesTotal: Int
    public var linesMemorized: Int

    public init(
        totalPlayerMoves: Int = 0,
        movesDue: Int = 0,
        newMoves: Int = 0,
        positionsMastered: Int = 0,
        linesTotal: Int = 0,
        linesMemorized: Int = 0
    ) {
        self.totalPlayerMoves = totalPlayerMoves
        self.movesDue = movesDue
        self.newMoves = newMoves
        self.positionsMastered = positionsMastered
        self.linesTotal = linesTotal
        self.linesMemorized = linesMemorized
    }

    public var masteryPercent: Int {
        guard totalPlayerMoves > 0 else { return 0 }
        return min(100, Int((Double(positionsMastered) / Double(totalPlayerMoves) * 100.0).rounded()))
    }
}
