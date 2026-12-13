import Foundation
import SwiftData
import OvertureCore

@Model
public final class CachedRepertoire {
    @Attribute(.unique) public var id: String
    public var name: String
    public var sideRaw: String
    public var startFen: String
    public var createdAt: String?
    public var updatedAt: String?

    public init(
        id: String,
        name: String,
        sideRaw: String,
        startFen: String,
        createdAt: String? = nil,
        updatedAt: String? = nil
    ) {
        self.id = id
        self.name = name
        self.sideRaw = sideRaw
        self.startFen = startFen
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    public var side: Side {
        Side(rawValue: sideRaw) ?? .white
    }
}

@Model
public final class CachedChapter {
    @Attribute(.unique) public var id: String
    public var repertoireId: String
    public var name: String
    public var entryFen: String
    public var entryMovesUciJson: String
    public var entryPly: Int
    public var entryPgn: String
    public var sortOrder: Int

    public init(
        id: String,
        repertoireId: String,
        name: String,
        entryFen: String,
        entryMovesUciJson: String,
        entryPly: Int,
        entryPgn: String = "",
        sortOrder: Int = 0
    ) {
        self.id = id
        self.repertoireId = repertoireId
        self.name = name
        self.entryFen = entryFen
        self.entryMovesUciJson = entryMovesUciJson
        self.entryPly = entryPly
        self.entryPgn = entryPgn
        self.sortOrder = sortOrder
    }

    public func toChapterItem() -> ChapterItem {
        let ucis = (try? JSONDecoder().decode([String].self, from: Data(entryMovesUciJson.utf8))) ?? []
        return ChapterItem(
            id: id,
            repertoireId: repertoireId,
            name: name,
            entryFen: entryFen,
            entryMovesUci: ucis,
            entryPly: entryPly,
            entryPgn: entryPgn,
            sortOrder: sortOrder
        )
    }
}

@Model
public final class CachedMove {
    @Attribute(.unique) public var id: String
    public var repertoireId: String
    public var fromFen: String
    public var uci: String
    public var san: String
    public var toFen: String
    public var priority: Int
    public var comment: String?
    public var nagsJson: String?
    public var arrowsJson: String?

    public init(
        id: String,
        repertoireId: String,
        fromFen: String,
        uci: String,
        san: String,
        toFen: String,
        priority: Int,
        comment: String? = nil,
        nagsJson: String? = nil,
        arrowsJson: String? = nil
    ) {
        self.id = id
        self.repertoireId = repertoireId
        self.fromFen = fromFen
        self.uci = uci
        self.san = san
        self.toFen = toFen
        self.priority = priority
        self.comment = comment
        self.nagsJson = nagsJson
        self.arrowsJson = arrowsJson
    }

    public func toCore() -> RepertoireMoveEdge {
        let nags = nagsJson.flatMap { try? JSONDecoder().decode([Int].self, from: Data($0.utf8)) }
        let arrows = arrowsJson.flatMap { try? JSONDecoder().decode([BoardArrow].self, from: Data($0.utf8)) }
        return RepertoireMoveEdge(
            id: id,
            repertoireId: repertoireId,
            fromFen: fromFen,
            uci: uci,
            san: san,
            toFen: toFen,
            priority: priority,
            comment: comment,
            nags: nags,
            arrows: arrows
        )
    }
}

@Model
public final class CachedSrsCard {
    @Attribute(.unique) public var id: String
    public var repertoireId: String
    public var fromFen: String
    public var targetUci: String
    public var stateRaw: String
    public var stability: Double
    public var difficulty: Double
    public var elapsedDays: Double
    public var scheduledDays: Double
    public var reps: Int
    public var lapses: Int
    public var learningSteps: Int
    public var dueAt: String
    public var lastReviewedAt: String?

    public init(from record: SrsCardRecord) {
        self.id = record.id
        self.repertoireId = record.repertoireId
        self.fromFen = record.fromFen
        self.targetUci = record.targetUci
        self.stateRaw = record.state.rawValue
        self.stability = record.stability
        self.difficulty = record.difficulty
        self.elapsedDays = record.elapsedDays
        self.scheduledDays = record.scheduledDays
        self.reps = record.reps
        self.lapses = record.lapses
        self.learningSteps = record.learningSteps
        self.dueAt = record.dueAt
        self.lastReviewedAt = record.lastReviewedAt
    }

    public func update(from record: SrsCardRecord) {
        stateRaw = record.state.rawValue
        stability = record.stability
        difficulty = record.difficulty
        elapsedDays = record.elapsedDays
        scheduledDays = record.scheduledDays
        reps = record.reps
        lapses = record.lapses
        learningSteps = record.learningSteps
        dueAt = record.dueAt
        lastReviewedAt = record.lastReviewedAt
    }

    public func toCore() -> SrsCardRecord {
        SrsCardRecord(
            id: id,
            repertoireId: repertoireId,
            fromFen: fromFen,
            targetUci: targetUci,
            state: SrsState(rawValue: stateRaw) ?? .new,
            stability: stability,
            difficulty: difficulty,
            elapsedDays: elapsedDays,
            scheduledDays: scheduledDays,
            reps: reps,
            lapses: lapses,
            learningSteps: learningSteps,
            dueAt: dueAt,
            lastReviewedAt: lastReviewedAt
        )
    }
}

@Model
public final class PendingReview {
    @Attribute(.unique) public var id: String
    public var cardId: String
    public var rating: Int
    public var correct: Bool
    public var usedHint: Bool
    public var elapsedMs: Int
    public var chainLength: Int
    public var createdAt: Date

    public init(
        id: String = UUID().uuidString,
        cardId: String,
        rating: Int,
        correct: Bool,
        usedHint: Bool,
        elapsedMs: Int,
        chainLength: Int,
        createdAt: Date = Date()
    ) {
        self.id = id
        self.cardId = cardId
        self.rating = rating
        self.correct = correct
        self.usedHint = usedHint
        self.elapsedMs = elapsedMs
        self.chainLength = chainLength
        self.createdAt = createdAt
    }
}

public struct WidgetSnapshot: Codable, Sendable {
    public var movesDue: Int
    public var dailyStreakDays: Int
    public var positionsMastered: Int
    public var totalPlayerMoves: Int
    public var nextOpeningName: String?
    public var updatedAt: Date

    public static let appGroupID = "group.com.cmcgrowth.overture"
    public static let storageKey = "overture_widget_snapshot_v1"

    public init(
        movesDue: Int,
        dailyStreakDays: Int,
        positionsMastered: Int,
        totalPlayerMoves: Int,
        nextOpeningName: String?,
        updatedAt: Date = Date()
    ) {
        self.movesDue = movesDue
        self.dailyStreakDays = dailyStreakDays
        self.positionsMastered = positionsMastered
        self.totalPlayerMoves = totalPlayerMoves
        self.nextOpeningName = nextOpeningName
        self.updatedAt = updatedAt
    }
}
