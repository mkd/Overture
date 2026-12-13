import Foundation
import os
import SwiftData
import WidgetKit
import OvertureCore

private let syncLogger = Logger(subsystem: "com.cmcgrowth.overture", category: "OfflineSync")

@MainActor
public final class OfflineSyncStore {
    public let container: ModelContainer
    private var context: ModelContext { container.mainContext }

    public init() {
        let schema = Schema([
            CachedRepertoire.self,
            CachedChapter.self,
            CachedMove.self,
            CachedSrsCard.self,
            PendingReview.self,
        ])
        let config = ModelConfiguration(schema: schema, isStoredInMemoryOnly: false)
        do {
            self.container = try ModelContainer(for: schema, configurations: [config])
        } catch {
            // Fall back to in-memory container if schema migration encounters corrupted local cache
            let fallback = ModelConfiguration(schema: schema, isStoredInMemoryOnly: true)
            self.container = try! ModelContainer(for: schema, configurations: [fallback])
        }
    }

    public func clearAll() {
        try? context.delete(model: CachedRepertoire.self)
        try? context.delete(model: CachedChapter.self)
        try? context.delete(model: CachedMove.self)
        try? context.delete(model: CachedSrsCard.self)
        try? context.delete(model: PendingReview.self)
        try? context.save()
        WidgetSnapshotWriter.clear()
    }

    public func applyFullSync(_ sync: SyncResponse) {
        do {
            try context.delete(model: CachedRepertoire.self)
            try context.delete(model: CachedChapter.self)
            try context.delete(model: CachedMove.self)
            try context.delete(model: CachedSrsCard.self)
            try context.save()
        } catch {
            syncLogger.error("Failed clearing SwiftData cache before full sync: \(error.localizedDescription, privacy: .public)")
        }

        for rep in sync.repertoires {
            context.insert(
                CachedRepertoire(
                    id: rep.id,
                    name: rep.name,
                    sideRaw: rep.side.rawValue,
                    startFen: rep.startFen,
                    createdAt: rep.createdAt,
                    updatedAt: rep.updatedAt
                )
            )
        }

        let encoder = JSONEncoder()
        for ch in sync.chapters {
            let ucisJson = (try? String(data: encoder.encode(ch.entryMovesUci), encoding: .utf8)) ?? "[]"
            context.insert(
                CachedChapter(
                    id: ch.id,
                    repertoireId: ch.repertoireId,
                    name: ch.name,
                    entryFen: ch.entryFen,
                    entryMovesUciJson: ucisJson,
                    entryPly: ch.entryPly,
                    entryPgn: ch.entryPgn ?? "",
                    sortOrder: ch.sortOrder ?? 0
                )
            )
        }

        for mv in sync.moves {
            let nagsJson = mv.nags.flatMap { try? String(data: encoder.encode($0), encoding: .utf8) }
            let arrowsJson = mv.arrows.flatMap { try? String(data: encoder.encode($0), encoding: .utf8) }
            context.insert(
                CachedMove(
                    id: mv.id,
                    repertoireId: mv.repertoireId,
                    fromFen: mv.fromFen,
                    uci: mv.uci,
                    san: mv.san,
                    toFen: mv.toFen,
                    priority: mv.priority,
                    comment: mv.comment,
                    nagsJson: nagsJson,
                    arrowsJson: arrowsJson
                )
            )
        }

        for card in sync.cards {
            context.insert(CachedSrsCard(from: card))
        }

        do {
            try context.save()
        } catch {
            syncLogger.error("Failed saving SwiftData cache after full sync: \(error.localizedDescription, privacy: .public)")
        }
    }

    public func upsertRepertoireDetail(_ detail: RepertoireDetailResponse) {
        let repId = detail.repertoire.id
        if let existing = try? context.fetch(FetchDescriptor<CachedRepertoire>(predicate: #Predicate { $0.id == repId })).first {
            existing.name = detail.repertoire.name
            existing.sideRaw = detail.repertoire.side.rawValue
            existing.startFen = detail.repertoire.startFen
            existing.updatedAt = detail.repertoire.updatedAt
        } else {
            context.insert(
                CachedRepertoire(
                    id: repId,
                    name: detail.repertoire.name,
                    sideRaw: detail.repertoire.side.rawValue,
                    startFen: detail.repertoire.startFen,
                    createdAt: detail.repertoire.createdAt,
                    updatedAt: detail.repertoire.updatedAt
                )
            )
        }

        do {
            try context.delete(model: CachedChapter.self, where: #Predicate { $0.repertoireId == repId })
            try context.delete(model: CachedMove.self, where: #Predicate { $0.repertoireId == repId })
            try context.delete(model: CachedSrsCard.self, where: #Predicate { $0.repertoireId == repId })
            try context.save()
        } catch {
            syncLogger.error("Failed clearing repertoire \(repId, privacy: .public) before upsert: \(error.localizedDescription, privacy: .public)")
        }

        let encoder = JSONEncoder()
        for ch in detail.chapters {
            let ucisJson = (try? String(data: encoder.encode(ch.entryMovesUci), encoding: .utf8)) ?? "[]"
            context.insert(
                CachedChapter(
                    id: ch.id,
                    repertoireId: ch.repertoireId,
                    name: ch.name,
                    entryFen: ch.entryFen,
                    entryMovesUciJson: ucisJson,
                    entryPly: ch.entryPly,
                    entryPgn: ch.entryPgn ?? "",
                    sortOrder: ch.sortOrder ?? 0
                )
            )
        }
        for mv in detail.moves {
            let nagsJson = mv.nags.flatMap { try? String(data: encoder.encode($0), encoding: .utf8) }
            let arrowsJson = mv.arrows.flatMap { try? String(data: encoder.encode($0), encoding: .utf8) }
            context.insert(
                CachedMove(
                    id: mv.id,
                    repertoireId: mv.repertoireId,
                    fromFen: mv.fromFen,
                    uci: mv.uci,
                    san: mv.san,
                    toFen: mv.toFen,
                    priority: mv.priority,
                    comment: mv.comment,
                    nagsJson: nagsJson,
                    arrowsJson: arrowsJson
                )
            )
        }
        for card in detail.cards {
            context.insert(CachedSrsCard(from: card))
        }

        do {
            try context.save()
        } catch {
            syncLogger.error("Failed saving repertoire \(repId, privacy: .public) detail: \(error.localizedDescription, privacy: .public)")
        }
    }

    public func loadSummaries(now: Date = Date()) -> [RepertoireSummary] {
        guard let reps = try? context.fetch(FetchDescriptor<CachedRepertoire>()) else { return [] }
        let chapters = (try? context.fetch(FetchDescriptor<CachedChapter>())) ?? []
        let moves = (try? context.fetch(FetchDescriptor<CachedMove>())) ?? []
        let cards = (try? context.fetch(FetchDescriptor<CachedSrsCard>())) ?? []

        let movesByRep = Dictionary(grouping: moves.map { $0.toCore() }, by: \.repertoireId)
        let cardsByRep = Dictionary(grouping: cards.map { $0.toCore() }, by: \.repertoireId)
        let chaptersByRep = Dictionary(grouping: chapters.map { $0.toChapterItem() }, by: \.repertoireId)
            .mapValues { list in list.sorted { ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0) } }

        return reps.map { rep in
            let repMoves = movesByRep[rep.id] ?? []
            let repCards = cardsByRep[rep.id] ?? []
            let repChapters = chaptersByRep[rep.id] ?? []
            let graph = RepertoireGraph(
                RepertoireGraphData(id: rep.id, name: rep.name, side: rep.side, startFen: rep.startFen, moves: repMoves)
            )
            return RepertoireSummary(
                id: rep.id,
                name: rep.name,
                side: rep.side,
                startFen: rep.startFen,
                chapterCount: repChapters.count,
                chapters: repChapters,
                moveCount: repMoves.count,
                metrics: graph.computeMetrics(cards: repCards, now: now),
                createdAt: rep.createdAt,
                updatedAt: rep.updatedAt
            )
        }
    }

    public func loadRepertoireDetail(id: String, now: Date = Date()) -> RepertoireDetailResponse? {
        guard let rep = try? context.fetch(FetchDescriptor<CachedRepertoire>(predicate: #Predicate { $0.id == id })).first else {
            return nil
        }
        let chapters = ((try? context.fetch(FetchDescriptor<CachedChapter>(predicate: #Predicate { $0.repertoireId == id }))) ?? [])
            .map { $0.toChapterItem() }
            .sorted { ($0.sortOrder ?? 0) < ($1.sortOrder ?? 0) }
        let moves = ((try? context.fetch(FetchDescriptor<CachedMove>(predicate: #Predicate { $0.repertoireId == id }))) ?? [])
            .map { $0.toCore() }
        let cards = ((try? context.fetch(FetchDescriptor<CachedSrsCard>(predicate: #Predicate { $0.repertoireId == id }))) ?? [])
            .map { $0.toCore() }

        let graph = RepertoireGraph(
            RepertoireGraphData(
                id: rep.id,
                name: rep.name,
                side: rep.side,
                startFen: rep.startFen,
                moves: moves,
                chapters: chapters.map { $0.toCore() }
            )
        )

        return RepertoireDetailResponse(
            repertoire: RepertoireHeader(
                id: rep.id,
                name: rep.name,
                side: rep.side,
                startFen: rep.startFen,
                createdAt: rep.createdAt,
                updatedAt: rep.updatedAt
            ),
            chapters: chapters,
            moves: moves,
            cards: cards,
            metrics: graph.computeMetrics(cards: cards, now: now)
        )
    }

    public func buildOfflineDrillSession(
        repertoireId: String?,
        chapterId: String?,
        durationMinutes: SessionDurationMinutes,
        includeNew: Bool,
        now: Date = Date()
    ) -> DrillSessionResponse {
        let reps = (try? context.fetch(FetchDescriptor<CachedRepertoire>())) ?? []
        let targetReps = estimateTargetReps(durationMinutes: durationMinutes)

        if let repId = repertoireId,
           let rep = reps.first(where: { $0.id == repId }),
           let detail = loadRepertoireDetail(id: rep.id, now: now) {
            let graph = RepertoireGraph(
                RepertoireGraphData(id: rep.id, name: rep.name, side: rep.side, startFen: rep.startFen, moves: detail.moves)
            )
            let chapterFen = chapterId.flatMap { cid in detail.chapters.first(where: { $0.id == cid })?.entryFen }
            let seqs = buildDrillSession(
                graph: graph,
                cards: detail.cards,
                now: now,
                durationMinutes: durationMinutes,
                maxReps: targetReps,
                chapterEntryFen: chapterFen,
                includeNew: includeNew
            )
            let totalSteps = seqs.reduce(0) { $0 + $1.steps.count }
            return DrillSessionResponse(
                durationMinutes: durationMinutes.rawValue,
                targetReps: targetReps,
                totalSteps: totalSteps,
                sequences: seqs
            )
        }

        var allSeqs: [DrillSequence] = []
        for rep in reps {
            guard let detail = loadRepertoireDetail(id: rep.id, now: now) else { continue }
            let graph = RepertoireGraph(
                RepertoireGraphData(id: rep.id, name: rep.name, side: rep.side, startFen: rep.startFen, moves: detail.moves)
            )
            allSeqs.append(
                contentsOf: buildDrillSession(
                    graph: graph,
                    cards: detail.cards,
                    now: now,
                    durationMinutes: durationMinutes,
                    maxReps: targetReps,
                    includeNew: includeNew
                )
            )
        }

        var trimmed: [DrillSequence] = []
        var totalSteps = 0
        for seq in allSeqs {
            if totalSteps >= targetReps { break }
            let remaining = targetReps - totalSteps
            if seq.steps.count <= remaining {
                trimmed.append(seq)
                totalSteps += seq.steps.count
            } else {
                let slice = Array(seq.steps.prefix(remaining))
                trimmed.append(
                    DrillSequence(
                        id: seq.id,
                        repertoireId: seq.repertoireId,
                        side: seq.side,
                        startFen: seq.startFen,
                        leadInMoves: seq.leadInMoves,
                        steps: slice
                    )
                )
                totalSteps += slice.count
            }
        }

        return DrillSessionResponse(
            durationMinutes: durationMinutes.rawValue,
            targetReps: targetReps,
            totalSteps: totalSteps,
            sequences: trimmed
        )
    }

    public func recordLocalOfflineReview(
        cardId: String,
        correct: Bool,
        usedHint: Bool,
        elapsedMs: Int,
        chainLength: Int,
        now: Date = Date()
    ) -> SrsCardRecord? {
        guard let cached = try? context.fetch(FetchDescriptor<CachedSrsCard>(predicate: #Predicate { $0.id == cardId })).first else {
            return nil
        }
        let record = cached.toCore()
        let scheduler = FSRSScheduler()
        let rating = scheduler.suggestRating(
            correct: correct,
            usedHint: usedHint,
            elapsedMs: elapsedMs,
            previousState: record.state
        )
        let reviewed = scheduler.review(record, rating: rating, now: now)
        cached.update(from: reviewed.card)
        context.insert(
            PendingReview(
                cardId: cardId,
                rating: rating.rawValue,
                correct: correct,
                usedHint: usedHint,
                elapsedMs: elapsedMs,
                chainLength: chainLength
            )
        )
        try? context.save()
        return reviewed.card
    }

    public func applyServerReviewCard(_ card: SrsCardRecord) {
        let cardId = card.id
        if let cached = try? context.fetch(FetchDescriptor<CachedSrsCard>(predicate: #Predicate { $0.id == cardId })).first {
            cached.update(from: card)
        } else {
            context.insert(CachedSrsCard(from: card))
        }
        try? context.save()
    }

    public func pendingReviewCount() -> Int {
        (try? context.fetchCount(FetchDescriptor<PendingReview>())) ?? 0
    }

    public func flushPendingReviews(using client: OvertureAPIClient) async -> Int {
        guard let pending = try? context.fetch(
            FetchDescriptor<PendingReview>(sortBy: [SortDescriptor(\.createdAt, order: .forward)])
        ), !pending.isEmpty else {
            return 0
        }

        var synced = 0
        for item in pending {
            do {
                let res = try await client.submitDrillReview(
                    cardId: item.cardId,
                    rating: item.rating,
                    correct: item.correct,
                    usedHint: item.usedHint,
                    elapsedMs: item.elapsedMs,
                    chainLength: item.chainLength
                )
                applyServerReviewCard(res.card)
                context.delete(item)
                synced += 1
            } catch let err as APIError where err.statusCode == 404 {
                // Card no longer exists on server; discard stale queued review
                context.delete(item)
            } catch {
                break
            }
        }
        try? context.save()
        return synced
    }
}

public enum WidgetSnapshotWriter {
    public static func write(
        repertoires: [RepertoireSummary],
        stats: StatsOverviewResponse?
    ) {
        let movesDue = stats?.totals.movesDue ?? repertoires.reduce(0) { $0 + $1.metrics.movesDue }
        let positionsMastered = stats?.totals.positionsMastered ?? repertoires.reduce(0) { $0 + $1.metrics.positionsMastered }
        let totalMoves = stats?.totals.totalPlayerMoves ?? repertoires.reduce(0) { $0 + $1.metrics.totalPlayerMoves }
        let streak = stats?.dailyStreakDays ?? 0
        let nextOpening = repertoires
            .filter { $0.metrics.movesDue > 0 }
            .sorted { $0.metrics.movesDue > $1.metrics.movesDue }
            .first?.name ?? repertoires.first?.name

        let snap = WidgetSnapshot(
            movesDue: movesDue,
            dailyStreakDays: streak,
            positionsMastered: positionsMastered,
            totalPlayerMoves: totalMoves,
            nextOpeningName: nextOpening
        )

        if let defaults = UserDefaults(suiteName: WidgetSnapshot.appGroupID),
           let data = try? JSONEncoder().encode(snap) {
            defaults.set(data, forKey: WidgetSnapshot.storageKey)
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    public static func clear() {
        if let defaults = UserDefaults(suiteName: WidgetSnapshot.appGroupID) {
            defaults.removeObject(forKey: WidgetSnapshot.storageKey)
        }
        WidgetCenter.shared.reloadAllTimelines()
    }
}
