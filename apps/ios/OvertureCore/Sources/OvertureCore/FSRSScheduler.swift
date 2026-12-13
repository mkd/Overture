import Foundation

public enum FSRSDateCoding {
    public static func format(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    public static func parse(_ iso: String?) -> Date? {
        guard let iso, !iso.isEmpty else { return nil }
        let frac = ISO8601DateFormatter()
        frac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = frac.date(from: iso) { return date }
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        return plain.date(from: iso)
    }
}

public struct FSRSConfig: Sendable {
    public let weights: [Double]
    public let desiredRetention: Double
    public let maximumInterval: Int
    public let enableShortTerm: Bool
    public let learningStepsMinutes: [Double]
    public let relearningStepsMinutes: [Double]
    public let graduatingInterval: Double

    public static let fsrs6DefaultWeights: [Double] = [
        0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
        0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542
    ]

    public init(
        weights: [Double] = FSRSConfig.fsrs6DefaultWeights,
        desiredRetention: Double = 0.9,
        maximumInterval: Int = 36500,
        enableShortTerm: Bool = true,
        learningStepsMinutes: [Double] = [1.0, 10.0],
        relearningStepsMinutes: [Double] = [10.0],
        graduatingInterval: Double = 1.0
    ) {
        self.weights = weights
        self.desiredRetention = desiredRetention
        self.maximumInterval = maximumInterval
        self.enableShortTerm = enableShortTerm
        self.learningStepsMinutes = learningStepsMinutes
        self.relearningStepsMinutes = relearningStepsMinutes
        self.graduatingInterval = graduatingInterval
    }
}

public struct FSRSScheduler: Sendable {
    public let config: FSRSConfig
    private static let sMin = 0.001
    private static let sMax = 36500.0
    private static let dMin = 1.0
    private static let dMax = 10.0
    private static let minutesPerDay = 1440.0
    private static let secondsPerDay = 86400.0

    public init(config: FSRSConfig = FSRSConfig()) {
        self.config = config
    }

    private func roundTo(_ value: Double, _ digits: Int = 8) -> Double {
        let mul = pow(10.0, Double(digits))
        return (value * mul).rounded() / mul
    }

    private func clamp(_ val: Double, _ lo: Double, _ hi: Double) -> Double {
        min(max(val, lo), hi)
    }

    private func decayFactor() -> (decay: Double, factor: Double) {
        let decay = -config.weights[20]
        let factor = roundTo(exp(pow(decay, -1.0) * log(0.9)) - 1.0, 8)
        return (decay, factor)
    }

    public func forgettingCurve(elapsedDays: Double, stability: Double) -> Double {
        guard stability > 0 else { return 0 }
        let (decay, factor) = decayFactor()
        return roundTo(pow(1.0 + factor * elapsedDays / stability, decay), 8)
    }

    private func initStability(_ rating: SrsRating) -> Double {
        clamp(config.weights[rating.rawValue - 1], Self.sMin, Self.sMax)
    }

    private func initDifficulty(_ rating: SrsRating) -> Double {
        let w = config.weights
        let d = w[4] - exp(Double(rating.rawValue - 1) * w[5]) + 1.0
        return roundTo(d, 8)
    }

    private func linearDamping(deltaD: Double, oldD: Double) -> Double {
        roundTo(deltaD * (10.0 - oldD) / 9.0, 8)
    }

    private func meanReversion(_ initial: Double, _ current: Double) -> Double {
        let w = config.weights
        return roundTo(w[7] * initial + (1.0 - w[7]) * current, 8)
    }

    private func nextDifficulty(_ d: Double, _ rating: SrsRating) -> Double {
        let deltaD = -config.weights[6] * Double(rating.rawValue - 3)
        let nextD = d + linearDamping(deltaD: deltaD, oldD: d)
        return clamp(meanReversion(initDifficulty(.easy), nextD), Self.dMin, Self.dMax)
    }

    private func nextRecallStability(d: Double, s: Double, r: Double, rating: SrsRating) -> Double {
        let w = config.weights
        let hardPenalty = rating == .hard ? w[15] : 1.0
        let easyBound = rating == .easy ? w[16] : 1.0
        let raw = s * (1.0 + exp(w[8]) * (11.0 - d) * pow(s, -w[9]) * (exp((1.0 - r) * w[10]) - 1.0) * hardPenalty * easyBound)
        return roundTo(clamp(raw, Self.sMin, Self.sMax), 8)
    }

    private func nextForgetStability(d: Double, s: Double, r: Double) -> Double {
        let w = config.weights
        let raw = w[11] * pow(d, -w[12]) * (pow(s + 1.0, w[13]) - 1.0) * exp((1.0 - r) * w[14])
        return roundTo(clamp(raw, Self.sMin, Self.sMax), 8)
    }

    private func nextShortTermStability(s: Double, rating: SrsRating) -> Double {
        let w = config.weights
        let sinc = pow(s, -w[19]) * exp(w[17] * (Double(rating.rawValue - 3) + w[18]))
        let maskedSinc = rating.rawValue >= SrsRating.hard.rawValue ? max(sinc, 1.0) : sinc
        return roundTo(clamp(s * maskedSinc, Self.sMin, Self.sMax), 8)
    }

    private func modelNextInterval(stability: Double) -> Double {
        let (decay, factor) = decayFactor()
        let raw = stability / factor * (pow(config.desiredRetention, 1.0 / decay) - 1.0)
        return Double(max(Int(raw.rounded()), 1))
    }

    private func nextMemoryState(
        d: Double,
        s: Double,
        elapsedDays: Int,
        rating: SrsRating
    ) -> (difficulty: Double, stability: Double, retrievability: Double) {
        if d == 0 && s == 0 {
            return (
                difficulty: clamp(initDifficulty(rating), Self.dMin, Self.dMax),
                stability: initStability(rating),
                retrievability: 0
            )
        }

        let r = forgettingCurve(elapsedDays: Double(elapsedDays), stability: s)
        let newS: Double
        if elapsedDays == 0 && config.enableShortTerm {
            newS = nextShortTermStability(s: s, rating: rating)
        } else if rating == .again {
            let sAfterFail = nextForgetStability(d: d, s: s, r: r)
            let w17 = config.enableShortTerm ? config.weights[17] : 0.0
            let w18 = config.enableShortTerm ? config.weights[18] : 0.0
            let nextSMin = s / exp(w17 * w18)
            newS = clamp(roundTo(nextSMin, 8), Self.sMin, sAfterFail)
        } else {
            newS = nextRecallStability(d: d, s: s, r: r, rating: rating)
        }

        return (
            difficulty: nextDifficulty(d, rating),
            stability: newS,
            retrievability: r
        )
    }

    public func calendarDayDifference(from: Date, to: Date) -> Int {
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = TimeZone(secondsFromGMT: 0)!
        let d1 = utc.startOfDay(for: from)
        let d2 = utc.startOfDay(for: to)
        let days = utc.dateComponents([.day], from: d1, to: d2).day ?? 0
        return max(0, days)
    }

    private struct StepPlan {
        let scheduledDays: Double
        let nextStep: Int
    }

    private func learningStepPlan(state: SrsState, currentStep: Int) -> [SrsRating: StepPlan] {
        let steps = (state == .relearning || state == .review)
            ? config.relearningStepsMinutes
            : config.learningStepsMinutes
        guard !steps.isEmpty, currentStep < steps.count else { return [:] }

        if state == .review {
            let stepMinutes = steps[max(0, currentStep)]
            return [.again: StepPlan(scheduledDays: stepMinutes / Self.minutesPerDay, nextStep: 0)]
        }

        let firstMinutes = steps[0]
        let secondMinutes: Double? = steps.count > 1 ? steps[1] : nil
        let hardMinutes = secondMinutes.map { (firstMinutes + $0) / 2.0 } ?? (firstMinutes * 1.5)

        var out: [SrsRating: StepPlan] = [
            .again: StepPlan(scheduledDays: firstMinutes / Self.minutesPerDay, nextStep: 0),
            .hard: StepPlan(scheduledDays: hardMinutes / Self.minutesPerDay, nextStep: currentStep),
        ]

        if currentStep + 1 < steps.count {
            let nextMin = (currentStep == 0 && secondMinutes != nil) ? secondMinutes! : steps[currentStep + 1]
            if nextMin > 0 {
                out[.good] = StepPlan(scheduledDays: nextMin / Self.minutesPerDay, nextStep: currentStep + 1)
            }
        }
        return out
    }

    private func candidateInterval(
        card: SrsCardRecord,
        stability: Double,
        rating: SrsRating,
        plans: [SrsRating: StepPlan]
    ) -> Double {
        let stepList = (card.state == .relearning || card.state == .review)
            ? config.relearningStepsMinutes
            : config.learningStepsMinutes
        let hasSteps = !stepList.isEmpty

        if let plan = plans[rating], config.enableShortTerm {
            return plan.scheduledDays
        }

        let modelDays = modelNextInterval(stability: stability)
        if !config.enableShortTerm {
            return modelDays
        }
        if rating == .again {
            return modelDays
        }
        return hasSteps ? max(modelDays, config.graduatingInterval) : modelDays
    }

    /// Replicates ts-fsrs `calculateScheduleDay` monotonic interval rule.
    private func monotonicInterval(for candidates: [Double]) -> Double {
        let maxInt = Double(config.maximumInterval)
        var scheduledDay: Double?
        var subDay = candidates[0]

        for idx in 0..<candidates.count {
            let interval = candidates[idx]
            if interval >= 1.0 {
                let prev = scheduledDay
                scheduledDay = min(prev.map { max(interval, $0 + 1.0) } ?? interval, maxInt)
            } else if scheduledDay == nil && idx > 0 {
                let raised = max(interval, subDay)
                let prevSec = (candidates[idx - 1] * Self.secondsPerDay).rounded()
                let subSec = (subDay * Self.secondsPerDay).rounded()
                let raisedSec = (raised * Self.secondsPerDay).rounded()
                if subDay > 0 && Int((interval * Self.secondsPerDay).rounded()) >= Int(prevSec) && Int(raisedSec) == Int(subSec) {
                    subDay = raised + 1.0 / Self.secondsPerDay
                } else {
                    subDay = raised
                }
            }
        }
        return scheduledDay ?? subDay
    }

    public func createNewCard(
        id: String,
        repertoireId: String,
        fromFen: String,
        targetUci: String,
        now: Date = Date()
    ) -> SrsCardRecord {
        let canon = (try? toCanonicalFen(fromFen)) ?? fromFen
        return SrsCardRecord(
            id: id,
            repertoireId: repertoireId,
            fromFen: canon,
            targetUci: targetUci.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
            state: .new,
            stability: 0,
            difficulty: 0,
            elapsedDays: 0,
            scheduledDays: 0,
            reps: 0,
            lapses: 0,
            learningSteps: 0,
            dueAt: FSRSDateCoding.format(now),
            lastReviewedAt: nil
        )
    }

    public func retrievability(of card: SrsCardRecord, now: Date = Date()) -> Double {
        guard card.state != .new,
              let lastDate = FSRSDateCoding.parse(card.lastReviewedAt),
              card.stability > 0 else {
            return 0
        }
        let elapsed = Double(calendarDayDifference(from: lastDate, to: now))
        return forgettingCurve(elapsedDays: elapsed, stability: card.stability)
    }

    public func isDue(_ card: SrsCardRecord, now: Date = Date()) -> Bool {
        guard let dueDate = FSRSDateCoding.parse(card.dueAt) else { return true }
        return dueDate.timeIntervalSince1970 <= now.timeIntervalSince1970
    }

    public func review(
        _ card: SrsCardRecord,
        rating: SrsRating,
        now: Date = Date()
    ) -> (card: SrsCardRecord, scheduledDays: Double, retrievability: Double) {
        let elapsedDays: Int
        if let last = FSRSDateCoding.parse(card.lastReviewedAt) {
            elapsedDays = calendarDayDifference(from: last, to: now)
        } else {
            elapsedDays = 0
        }

        let currentR = retrievability(of: card, now: now)
        let plans = config.enableShortTerm ? learningStepPlan(state: card.state, currentStep: card.learningSteps) : [:]

        // Compute candidate intervals up to `rating` for monotonic guarantee
        let ratingsUpToTarget: [SrsRating] = [.again, .hard, .good, .easy].filter { $0.rawValue <= rating.rawValue }
        var stateForTarget: (difficulty: Double, stability: Double, retrievability: Double)!
        var candidates: [Double] = []

        for r in ratingsUpToTarget {
            let mem = nextMemoryState(d: card.difficulty, s: card.stability, elapsedDays: elapsedDays, rating: r)
            if r == rating {
                stateForTarget = mem
            }
            candidates.append(candidateInterval(card: card, stability: mem.stability, rating: r, plans: plans))
        }

        let finalIntervalDays = min(monotonicInterval(for: candidates), Double(config.maximumInterval))
        let storedScheduledDays = floor(max(0.0, finalIntervalDays))

        let nextDue: Date
        if finalIntervalDays >= 1.0 {
            let days = Int(finalIntervalDays.rounded())
            nextDue = now.addingTimeInterval(Double(days) * Self.secondsPerDay)
        } else {
            let seconds = (finalIntervalDays * Self.secondsPerDay).rounded()
            nextDue = now.addingTimeInterval(seconds)
        }

        var nextState: SrsState = .review
        var nextLearningStep = 0
        if finalIntervalDays < config.graduatingInterval {
            switch card.state {
            case .new, .learning: nextState = .learning
            case .review, .relearning: nextState = .relearning
            }
            if let matchedPlan = plans[rating] {
                nextLearningStep = max(0, matchedPlan.nextStep)
            }
        }

        let nextLapses = card.lapses + ((card.state == .review && rating == .again) ? 1 : 0)

        let updated = SrsCardRecord(
            id: card.id,
            repertoireId: card.repertoireId,
            fromFen: card.fromFen,
            targetUci: card.targetUci,
            state: nextState,
            stability: stateForTarget.stability,
            difficulty: stateForTarget.difficulty,
            elapsedDays: Double(elapsedDays),
            scheduledDays: storedScheduledDays,
            reps: card.reps + 1,
            lapses: nextLapses,
            learningSteps: nextLearningStep,
            dueAt: FSRSDateCoding.format(nextDue),
            lastReviewedAt: FSRSDateCoding.format(now)
        )

        return (updated, storedScheduledDays, currentR)
    }

    public func suggestRating(
        correct: Bool,
        usedHint: Bool,
        elapsedMs: Int,
        previousState: SrsState
    ) -> SrsRating {
        if !correct { return .again }
        if usedHint || elapsedMs > 12_000 { return .hard }
        if previousState == .review && elapsedMs <= 2_500 { return .easy }
        return .good
    }
}

// MARK: - Drill Session Builder

public func estimateTargetReps(durationMinutes: SessionDurationMinutes) -> Int {
    switch durationMinutes {
    case .five: return 18
    case .ten: return 36
    case .fifteen: return 54
    }
}

public func evaluateDrillAttempt(step: DrillStep, playedUci: String) -> DrillAttemptOutcome {
    let normalized = playedUci.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if normalized == step.targetUci.lowercased() {
        return .correct
    }
    if step.acceptableUcis.contains(where: { $0.lowercased() == normalized }) {
        return .alternate
    }
    return .wrong
}

public func buildDrillSession(
    graph: RepertoireGraph,
    cards: [SrsCardRecord],
    now: Date = Date(),
    durationMinutes: SessionDurationMinutes = .ten,
    maxReps: Int? = nil,
    chapterEntryFen: String? = nil,
    includeNew: Bool = true,
    leadInPlies: Int = 2,
    maxChainLength: Int = 3
) -> [DrillSequence] {
    let entryFen = (try? toCanonicalFen(chapterEntryFen ?? graph.startFen)) ?? graph.startFen
    let safeMaxChain = min(3, max(1, maxChainLength))
    let targetReps = max(1, maxReps ?? estimateTargetReps(durationMinutes: durationMinutes))
    let safeLeadIn = max(0, leadInPlies)

    // BFS depths from entryFen
    var depths: [String: Int] = [entryFen: 0]
    var bfsQueue = [entryFen]
    var bfsIdx = 0
    while bfsIdx < bfsQueue.count {
        let fen = bfsQueue[bfsIdx]
        bfsIdx += 1
        let d = depths[fen] ?? 0
        for edge in graph.getOutgoingMoves(fen) {
            if depths[edge.toFen] == nil {
                depths[edge.toFen] = d + 1
                bfsQueue.append(edge.toFen)
            }
        }
    }

    var cardByKey: [String: SrsCardRecord] = [:]
    for card in cards where card.repertoireId == graph.id {
        let canon = (try? toCanonicalFen(card.fromFen)) ?? card.fromFen
        cardByKey["\(canon)|\(card.targetUci.lowercased())"] = card
    }

    struct Candidate {
        let card: SrsCardRecord
        let edge: RepertoireMoveEdge
        let depthFromEntry: Int
        let isNew: Bool
        let dueTime: TimeInterval
    }

    let scheduler = FSRSScheduler()
    var dueReviewCandidates: [Candidate] = []
    var newCandidates: [Candidate] = []

    for (_, card) in cardByKey {
        let fromFen = (try? toCanonicalFen(card.fromFen)) ?? card.fromFen
        guard let depth = depths[fromFen] else { continue }
        guard isPlayerTurn(fen: fromFen, repertoireSide: graph.side) else { continue }
        guard let edge = graph.getEdge(fromFen: fromFen, uci: card.targetUci) else { continue }
        guard scheduler.isDue(card, now: now) else { continue }

        let dueTime = FSRSDateCoding.parse(card.dueAt)?.timeIntervalSince1970 ?? 0
        let cand = Candidate(
            card: card,
            edge: edge,
            depthFromEntry: depth,
            isNew: card.state == .new,
            dueTime: dueTime
        )
        if cand.isNew {
            if includeNew { newCandidates.append(cand) }
        } else {
            dueReviewCandidates.append(cand)
        }
    }

    dueReviewCandidates.sort {
        if $0.dueTime != $1.dueTime { return $0.dueTime < $1.dueTime }
        if $0.depthFromEntry != $1.depthFromEntry { return $0.depthFromEntry < $1.depthFromEntry }
        return $0.edge.priority < $1.edge.priority
    }
    newCandidates.sort {
        if $0.depthFromEntry != $1.depthFromEntry { return $0.depthFromEntry < $1.depthFromEntry }
        if $0.edge.priority != $1.edge.priority { return $0.edge.priority < $1.edge.priority }
        return $0.edge.san < $1.edge.san
    }

    let ordered = dueReviewCandidates + newCandidates
    if ordered.isEmpty { return [] }

    var candidateListByFen: [String: [Candidate]] = [:]
    for cand in ordered {
        candidateListByFen[cand.edge.fromFen, default: []].append(cand)
    }

    func edgeKey(_ edge: RepertoireMoveEdge) -> String {
        "\(edge.fromFen)|\(edge.uci.lowercased())"
    }

    func toPlayed(_ edge: RepertoireMoveEdge) -> PlayedMoveInfo {
        PlayedMoveInfo(uci: edge.uci, san: edge.san, fromFen: edge.fromFen, toFen: edge.toFen)
    }

    var consumed: Set<String> = []
    var sequences: [DrillSequence] = []
    var totalSteps = 0

    for seed in ordered {
        if totalSteps >= targetReps { break }
        let seedKey = edgeKey(seed.edge)
        if consumed.contains(seedKey) { continue }
        consumed.insert(seedKey)

        let shortestPath = graph.findShortestPath(toFen: seed.edge.fromFen, from: entryFen) ?? []
        let leadInEdges = safeLeadIn > 0 ? Array(shortestPath.suffix(safeLeadIn)) : []
        let leadInMoves = leadInEdges.map(toPlayed)
        let startFen = leadInMoves.first?.fromFen ?? seed.edge.fromFen

        var steps: [DrillStep] = [
            DrillStep(
                cardId: seed.card.id,
                fromFen: seed.edge.fromFen,
                targetUci: seed.edge.uci,
                targetSan: seed.edge.san,
                acceptableUcis: graph.getAcceptableUcis(seed.edge.fromFen),
                opponentReplyBefore: nil
            )
        ]
        totalSteps += 1
        var lastPlayerEdge = seed.edge

        while steps.count < safeMaxChain && totalSteps < targetReps {
            let oppReplies = graph.getOutgoingMoves(lastPlayerEdge.toFen)
            var nextCand: Candidate?
            var matchedOpp: RepertoireMoveEdge?

            for oppEdge in oppReplies {
                let followUps = candidateListByFen[oppEdge.toFen] ?? []
                if let avail = followUps.first(where: { !consumed.contains(edgeKey($0.edge)) }) {
                    nextCand = avail
                    matchedOpp = oppEdge
                    break
                }
            }

            guard let foundCand = nextCand, let foundOpp = matchedOpp else { break }
            consumed.insert(edgeKey(foundCand.edge))
            steps.append(
                DrillStep(
                    cardId: foundCand.card.id,
                    fromFen: foundCand.edge.fromFen,
                    targetUci: foundCand.edge.uci,
                    targetSan: foundCand.edge.san,
                    acceptableUcis: graph.getAcceptableUcis(foundCand.edge.fromFen),
                    opponentReplyBefore: toPlayed(foundOpp)
                )
            )
            totalSteps += 1
            lastPlayerEdge = foundCand.edge
        }

        sequences.append(
            DrillSequence(
                id: "seq_\(seed.card.id)",
                repertoireId: graph.id,
                side: graph.side,
                startFen: startFen,
                leadInMoves: leadInMoves,
                steps: steps
            )
        )
    }

    return sequences
}
