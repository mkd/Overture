import Foundation

public struct RepertoireGraph: Sendable {
    public let id: String
    public let name: String
    public let side: Side
    public let startFen: String
    public let chapters: [RepertoireChapter]
    public let moves: [RepertoireMoveEdge]

    private let outgoing: [String: [RepertoireMoveEdge]]
    private let incoming: [String: [RepertoireMoveEdge]]
    private let edgeByKey: [String: RepertoireMoveEdge]

    private static func edgeKey(_ fromFen: String, _ uci: String) -> String {
        "\(fromFen)|\(uci.lowercased())"
    }

    public init(_ data: RepertoireGraphData) {
        self.id = data.id
        self.name = data.name
        self.side = data.side
        self.startFen = (try? toCanonicalFen(data.startFen ?? START_CANONICAL_FEN)) ?? START_CANONICAL_FEN
        self.chapters = data.chapters.map { ch in
            RepertoireChapter(
                id: ch.id,
                repertoireId: ch.repertoireId,
                name: ch.name,
                entryFen: (try? toCanonicalFen(ch.entryFen)) ?? START_CANONICAL_FEN,
                entryMovesUci: ch.entryMovesUci.map { $0.lowercased() },
                entryPly: ch.entryPly
            )
        }

        var edgeMap: [String: RepertoireMoveEdge] = [:]
        for rawEdge in data.moves {
            let fromFen = (try? toCanonicalFen(rawEdge.fromFen)) ?? rawEdge.fromFen
            let toFen = (try? toCanonicalFen(rawEdge.toFen)) ?? rawEdge.toFen
            let uci = rawEdge.uci.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let key = Self.edgeKey(fromFen, uci)

            var normalized = rawEdge
            normalized.repertoireId = rawEdge.repertoireId.isEmpty ? data.id : rawEdge.repertoireId
            normalized.fromFen = fromFen
            normalized.toFen = toFen
            normalized.uci = uci

            if let existing = edgeMap[key] {
                let preferred = normalized.priority < existing.priority ? normalized : existing
                let secondary = preferred.id == normalized.id ? existing : normalized
                var merged = preferred
                if (merged.comment ?? "").isEmpty { merged.comment = secondary.comment }
                if (merged.nags ?? []).isEmpty { merged.nags = secondary.nags }
                if (merged.arrows ?? []).isEmpty { merged.arrows = secondary.arrows }
                edgeMap[key] = merged
            } else {
                edgeMap[key] = normalized
            }
        }

        let sortedMoves = edgeMap.values.sorted {
            if $0.priority != $1.priority { return $0.priority < $1.priority }
            return $0.san < $1.san
        }

        var outMap: [String: [RepertoireMoveEdge]] = [:]
        var inMap: [String: [RepertoireMoveEdge]] = [:]
        for edge in sortedMoves {
            outMap[edge.fromFen, default: []].append(edge)
            inMap[edge.toFen, default: []].append(edge)
        }

        self.edgeByKey = edgeMap
        self.moves = sortedMoves
        self.outgoing = outMap
        self.incoming = inMap
    }

    public func getEdge(fromFen: String, uci: String) -> RepertoireMoveEdge? {
        let canon = (try? toCanonicalFen(fromFen)) ?? fromFen
        return edgeByKey[Self.edgeKey(canon, uci)]
    }

    public func getOutgoingMoves(_ fen: String) -> [RepertoireMoveEdge] {
        let canon = (try? toCanonicalFen(fen)) ?? fen
        return outgoing[canon] ?? []
    }

    public func getIncomingMoves(_ fen: String) -> [RepertoireMoveEdge] {
        let canon = (try? toCanonicalFen(fen)) ?? fen
        return incoming[canon] ?? []
    }

    public func getPlayerMoves(_ fen: String) -> [RepertoireMoveEdge] {
        let canon = (try? toCanonicalFen(fen)) ?? fen
        guard isPlayerTurn(fen: canon, repertoireSide: side) else { return [] }
        return outgoing[canon] ?? []
    }

    public func getAcceptableUcis(_ fen: String) -> [String] {
        getPlayerMoves(fen).map(\.uci)
    }

    public func getTranspositionParents(_ fen: String) -> [RepertoireMoveEdge] {
        let inc = getIncomingMoves(fen)
        return inc.count > 1 ? inc : []
    }

    public func getReachableFens(entryFen: String? = nil) -> Set<String> {
        let start = (try? toCanonicalFen(entryFen ?? startFen)) ?? startFen
        var visited: Set<String> = [start]
        var queue: [String] = [start]
        var idx = 0

        while idx < queue.count {
            let fen = queue[idx]
            idx += 1
            for edge in outgoing[fen] ?? [] {
                if !visited.contains(edge.toFen) {
                    visited.insert(edge.toFen)
                    queue.append(edge.toFen)
                }
            }
        }
        return visited
    }

    public func getAllPlayerEdges(entryFen: String? = nil) -> [RepertoireMoveEdge] {
        let reachable = getReachableFens(entryFen: entryFen)
        return moves.filter { reachable.contains($0.fromFen) && isPlayerTurn(fen: $0.fromFen, repertoireSide: side) }
    }

    public func findShortestPath(toFen targetFen: String, from entryFen: String? = nil) -> [RepertoireMoveEdge]? {
        let start = (try? toCanonicalFen(entryFen ?? startFen)) ?? startFen
        let target = (try? toCanonicalFen(targetFen)) ?? targetFen
        if start == target { return [] }

        var visited: Set<String> = [start]
        var parentEdge: [String: RepertoireMoveEdge] = [:]
        var queue: [String] = [start]
        var idx = 0

        while idx < queue.count {
            let current = queue[idx]
            idx += 1
            for edge in outgoing[current] ?? [] {
                if visited.contains(edge.toFen) { continue }
                visited.insert(edge.toFen)
                parentEdge[edge.toFen] = edge
                if edge.toFen == target {
                    var path: [RepertoireMoveEdge] = []
                    var cursor = target
                    while cursor != start, let step = parentEdge[cursor] {
                        path.append(step)
                        cursor = step.fromFen
                    }
                    return path.reversed()
                }
                queue.append(edge.toFen)
            }
        }
        return nil
    }

    /// Finds the shallowest player turn reachable from `fromFen` (default: repertoire root) with no saved player response yet.
    public func findFirstGap(fromFen: String? = nil) -> (gapFen: String, pathFromOrigin: [RepertoireMoveEdge])? {
        let origin = (try? toCanonicalFen(fromFen ?? startFen)) ?? startFen
        var visited: Set<String> = [origin]
        var parentEdge: [String: RepertoireMoveEdge] = [:]
        var queue: [String] = [origin]
        var idx = 0

        while idx < queue.count {
            let current = queue[idx]
            idx += 1
            let outs = outgoing[current] ?? []
            if isPlayerTurn(fen: current, repertoireSide: side) && outs.isEmpty {
                var path: [RepertoireMoveEdge] = []
                var cursor = current
                while cursor != origin, let step = parentEdge[cursor] {
                    path.append(step)
                    cursor = step.fromFen
                }
                return (current, path.reversed())
            }
            for edge in outs {
                if !visited.contains(edge.toFen) {
                    visited.insert(edge.toFen)
                    parentEdge[edge.toFen] = edge
                    queue.append(edge.toFen)
                }
            }
        }
        return nil
    }

    public func enumerateLeafLines(entryFen: String? = nil, maxDepth: Int = 40) -> [[RepertoireMoveEdge]] {
        let start = (try? toCanonicalFen(entryFen ?? startFen)) ?? startFen
        if (outgoing[start] ?? []).isEmpty {
            return []
        }

        var lines: [[RepertoireMoveEdge]] = []
        var visitedInPath: Set<String> = [start]
        var stack: [RepertoireMoveEdge] = []

        func dfs(_ currentFen: String) {
            let candidates = (outgoing[currentFen] ?? []).filter { !visitedInPath.contains($0.toFen) }
            if candidates.isEmpty || stack.count >= maxDepth {
                if !stack.isEmpty {
                    lines.append(stack)
                }
                return
            }

            for edge in candidates {
                visitedInPath.insert(edge.toFen)
                stack.append(edge)
                dfs(edge.toFen)
                stack.removeLast()
                visitedInPath.remove(edge.toFen)
            }
        }

        dfs(start)
        return lines
    }

    public func computeMetrics(
        cards: [SrsCardRecord],
        now: Date = Date(),
        masteryStabilityDays: Double = 7
    ) -> RepertoireMetrics {
        let nowInterval = now.timeIntervalSince1970
        var cardByKey: [String: SrsCardRecord] = [:]
        for card in cards where card.repertoireId == id {
            let canon = (try? toCanonicalFen(card.fromFen)) ?? card.fromFen
            cardByKey[Self.edgeKey(canon, card.targetUci)] = card
        }

        let playerEdges = getAllPlayerEdges(entryFen: startFen)
        var movesDue = 0
        var newMoves = 0
        var positionsMastered = 0

        for edge in playerEdges {
            guard let card = cardByKey[Self.edgeKey(edge.fromFen, edge.uci)] else {
                movesDue += 1
                newMoves += 1
                continue
            }
            if let dueDate = FSRSDateCoding.parse(card.dueAt), dueDate.timeIntervalSince1970 <= nowInterval {
                movesDue += 1
            } else if FSRSDateCoding.parse(card.dueAt) == nil {
                movesDue += 1
            }
            if card.state == .new {
                newMoves += 1
            }
            if card.state == .review && card.stability >= masteryStabilityDays {
                positionsMastered += 1
            }
        }

        let lines = enumerateLeafLines(entryFen: startFen)
        var linesMemorized = 0
        for line in lines {
            let playerLineEdges = line.filter { isPlayerTurn(fen: $0.fromFen, repertoireSide: side) }
            guard !playerLineEdges.isEmpty else { continue }
            let allMastered = playerLineEdges.allSatisfy { edge in
                guard let card = cardByKey[Self.edgeKey(edge.fromFen, edge.uci)] else { return false }
                return card.state == .review && card.stability >= masteryStabilityDays
            }
            if allMastered {
                linesMemorized += 1
            }
        }

        return RepertoireMetrics(
            totalPlayerMoves: playerEdges.count,
            movesDue: movesDue,
            newMoves: newMoves,
            positionsMastered: positionsMastered,
            linesTotal: lines.count,
            linesMemorized: linesMemorized
        )
    }
}

// MARK: - PGN Parsing & Exporting

private enum PgnToken {
    case comment(String)
    case nag(Int)
    case lparen
    case rparen
    case result
    case san(String, suffixNags: [Int])
}

private let suffixNagMap: [String: Int] = [
    "!": 1,
    "?": 2,
    "!!": 3,
    "??": 4,
    "!?": 5,
    "?!": 6,
]

private let resultMarkers: Set<String> = ["1-0", "0-1", "1/2-1/2", "*"]

private func tokenizePgnMovetext(_ movetext: String) -> [PgnToken] {
    var tokens: [PgnToken] = []
    let chars = Array(movetext)
    var i = 0

    while i < chars.count {
        let ch = chars[i]

        if ch.isWhitespace {
            i += 1
            continue
        }

        if ch == "{" {
            var end = i + 1
            while end < chars.count && chars[end] != "}" {
                end += 1
            }
            let comment = String(chars[(i + 1)..<end]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !comment.isEmpty {
                tokens.append(.comment(comment))
            }
            i = end < chars.count ? end + 1 : chars.count
            continue
        }

        if ch == ";" {
            var end = i + 1
            while end < chars.count && chars[end] != "\n" {
                end += 1
            }
            i = end + 1
            continue
        }

        if ch == "(" {
            tokens.append(.lparen)
            i += 1
            continue
        }

        if ch == ")" {
            tokens.append(.rparen)
            i += 1
            continue
        }

        if ch == "$" {
            var j = i + 1
            while j < chars.count && chars[j].isNumber {
                j += 1
            }
            if let num = Int(String(chars[(i + 1)..<j])) {
                tokens.append(.nag(num))
            }
            i = j
            continue
        }

        var j = i
        while j < chars.count {
            let c = chars[j]
            if c.isWhitespace || c == "{" || c == "}" || c == "(" || c == ")" || c == ";" || c == "$" {
                break
            }
            j += 1
        }
        let word = String(chars[i..<j])
        i = j

        if word.isEmpty || word.range(of: #"^\d+\.+$"#, options: .regularExpression) != nil {
            continue
        }

        if resultMarkers.contains(word) {
            tokens.append(.result)
            continue
        }

        let stripped = word.replacingOccurrences(of: #"^\d+\.+"#, with: "", options: .regularExpression)
        if stripped.isEmpty { continue }

        var suffix = ""
        var san = stripped
        if let range = stripped.range(of: #"[!?]+$"#, options: .regularExpression) {
            suffix = String(stripped[range])
            san = String(stripped[..<range.lowerBound])
        }
        let suffixNags = suffixNagMap[suffix].map { [$0] } ?? []

        if !san.isEmpty {
            tokens.append(.san(san, suffixNags: suffixNags))
        }
    }

    return tokens
}

public func parsePgnToEdges(
    pgn: String,
    repertoireId: String
) -> (startFen: String, moves: [RepertoireMoveEdge], warnings: [String]) {
    var warnings: [String] = []
    let cleaned = pgn
        .replacingOccurrences(of: "\u{FEFF}", with: "")
        .replacingOccurrences(of: "\r\n", with: "\n")

    // Split multi-game PGNs starting with [Event "
    var chunks: [String] = []
    var currentChunk: [String] = []
    for line in cleaned.components(separatedBy: "\n") {
        let trimmedLine = line.trimmingCharacters(in: .whitespaces)
        if trimmedLine.range(of: #"^\[Event\s+""#, options: [.regularExpression, .caseInsensitive]) != nil,
           !currentChunk.isEmpty {
            let joined = currentChunk.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty { chunks.append(joined) }
            currentChunk = [line]
        } else {
            currentChunk.append(line)
        }
    }
    let finalJoined = currentChunk.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    if !finalJoined.isEmpty { chunks.append(finalJoined) }

    var primaryStartFen = START_CANONICAL_FEN
    var edges: [String: RepertoireMoveEdge] = [:]
    var edgeOrder: [String] = []
    var siblingCount: [String: Int] = [:]
    var edgeSeq = 0

    struct Frame {
        var currentFen: String
        var lastFromFen: String?
        var lastEdgeKey: String?
        var broken: Bool
    }

    for (chunkIdx, chunk) in chunks.enumerated() {
        var chunkStartFen = START_CANONICAL_FEN
        var movetextStartOffset = 0

        let nsChunk = chunk as NSString
        if let regex = try? NSRegularExpression(pattern: #"^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]\s*$"#, options: [.anchorsMatchLines]) {
            let matches = regex.matches(in: chunk, range: NSRange(location: 0, length: nsChunk.length))
            for match in matches {
                let tag = nsChunk.substring(with: match.range(at: 1))
                let val = nsChunk.substring(with: match.range(at: 2)).replacingOccurrences(of: "\\\"", with: "\"")
                movetextStartOffset = match.range.location + match.range.length
                if tag == "FEN" {
                    if let canon = try? toCanonicalFen(val) {
                        chunkStartFen = canon
                    } else {
                        warnings.append("Invalid [FEN] header \"\(val)\", falling back to standard starting position.")
                        chunkStartFen = START_CANONICAL_FEN
                    }
                }
            }
        }

        if chunkIdx == 0 {
            primaryStartFen = chunkStartFen
        }

        let movetext = nsChunk.substring(from: min(movetextStartOffset, nsChunk.length))
        let tokens = tokenizePgnMovetext(movetext)

        var stack: [Frame] = [Frame(currentFen: chunkStartFen, lastFromFen: nil, lastEdgeKey: nil, broken: false)]

        for token in tokens {
            guard !stack.isEmpty else { break }

            switch token {
            case .result:
                stack = [Frame(currentFen: chunkStartFen, lastFromFen: nil, lastEdgeKey: nil, broken: false)]
            case .lparen:
                let top = stack[stack.count - 1]
                let branchStartFen = top.lastFromFen ?? top.currentFen
                stack.append(Frame(currentFen: branchStartFen, lastFromFen: nil, lastEdgeKey: nil, broken: false))
            case .rparen:
                if stack.count > 1 {
                    stack.removeLast()
                } else {
                    warnings.append("Unmatched closing parenthesis \")\" in PGN.")
                }
            case .comment(let commentText):
                let top = stack[stack.count - 1]
                if top.broken { continue }
                if let lastKey = top.lastEdgeKey, var edge = edges[lastKey] {
                    edge.comment = edge.comment.map { "\($0)\n\(commentText)" } ?? commentText
                    edges[lastKey] = edge
                }
            case .nag(let nagNum):
                let top = stack[stack.count - 1]
                if top.broken { continue }
                if let lastKey = top.lastEdgeKey, var edge = edges[lastKey] {
                    var existing = edge.nags ?? []
                    if !existing.contains(nagNum) {
                        existing.append(nagNum)
                        edge.nags = existing
                        edges[lastKey] = edge
                    }
                }
            case .san(let sanText, let suffixNags):
                if stack[stack.count - 1].broken { continue }
                let fromFenNow = stack[stack.count - 1].currentFen
                guard let played = applyMove(fen: fromFenNow, move: sanText) else {
                    warnings.append("Illegal or unrecognized move \"\(sanText)\" from \"\(fromFenNow)\".")
                    stack[stack.count - 1].broken = true
                    continue
                }

                let key = "\(played.fromFen)|\(played.uci.lowercased())"
                if var existing = edges[key] {
                    if !suffixNags.isEmpty {
                        var existingNags = existing.nags ?? []
                        for n in suffixNags where !existingNags.contains(n) {
                            existingNags.append(n)
                        }
                        existing.nags = existingNags
                        edges[key] = existing
                    }
                } else {
                    let priority = siblingCount[played.fromFen] ?? 0
                    siblingCount[played.fromFen] = priority + 1
                    edgeSeq += 1
                    let edge = RepertoireMoveEdge(
                        id: "\(repertoireId)_e_\(edgeSeq)",
                        repertoireId: repertoireId,
                        fromFen: played.fromFen,
                        uci: played.uci,
                        san: played.san,
                        toFen: played.toFen,
                        priority: priority,
                        nags: suffixNags.isEmpty ? nil : suffixNags
                    )
                    edges[key] = edge
                    edgeOrder.append(key)
                }

                stack[stack.count - 1].lastFromFen = played.fromFen
                stack[stack.count - 1].lastEdgeKey = key
                stack[stack.count - 1].currentFen = played.toFen
            }
        }
    }

    let sortedMoves = edgeOrder.compactMap { edges[$0] }.sorted {
        if $0.priority != $1.priority { return $0.priority < $1.priority }
        return $0.san < $1.san
    }
    return (primaryStartFen, sortedMoves, warnings)
}

public func exportGraphToPgn(
    _ graph: RepertoireGraph,
    event: String? = nil,
    entryFen: String? = nil
) -> String {
    let resolvedEntry = (try? toCanonicalFen(entryFen ?? graph.startFen)) ?? graph.startFen
    let eventName = (event ?? graph.name).replacingOccurrences(of: "\"", with: "\\\"")
    var headers = ["[Event \"\(eventName)\"]"]

    if resolvedEntry != START_CANONICAL_FEN {
        headers.append("[SetUp \"1\"]")
        let full = (try? toFullFen(resolvedEntry)) ?? "\(resolvedEntry) 0 1"
        headers.append("[FEN \"\(full)\"]")
    }

    var visited: Set<String> = [resolvedEntry]

    func formatSingleEdge(_ edge: RepertoireMoveEdge, moveNumber: Int, isWhite: Bool, forceNumber: Bool) -> String {
        var parts: [String] = []
        if isWhite {
            parts.append("\(moveNumber). \(edge.san)")
        } else if forceNumber {
            parts.append("\(moveNumber)... \(edge.san)")
        } else {
            parts.append(edge.san)
        }
        if let nags = edge.nags {
            for n in nags { parts.append("$\(n)") }
        }
        if let comment = edge.comment?.trimmingCharacters(in: .whitespacesAndNewlines), !comment.isEmpty {
            let safe = comment.replacingOccurrences(of: "{", with: "").replacingOccurrences(of: "}", with: "")
            parts.append("{ \(safe) }")
        }
        return parts.joined(separator: " ")
    }

    func renderLine(_ fen: String, moveNumber: Int, forceNumber: Bool) -> String {
        let candidates = graph.getOutgoingMoves(fen).filter { !visited.contains($0.toFen) }
        guard let main = candidates.first else { return "" }

        let isWhite = ((try? sideToMove(fen)) ?? .white) == .white
        let nextMoveNumber = isWhite ? moveNumber : moveNumber + 1

        var tokens = [formatSingleEdge(main, moveNumber: moveNumber, isWhite: isWhite, forceNumber: forceNumber)]
        let hasMainComment = !(main.comment ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let sidelines = Array(candidates.dropFirst())

        for alt in sidelines {
            visited.insert(alt.toFen)
            let altHead = formatSingleEdge(alt, moveNumber: moveNumber, isWhite: isWhite, forceNumber: true)
            let altTail = renderLine(alt.toFen, moveNumber: nextMoveNumber, forceNumber: false)
            visited.remove(alt.toFen)
            tokens.append(altTail.isEmpty ? "(\(altHead))" : "(\(altHead) \(altTail))")
        }

        visited.insert(main.toFen)
        let shouldForceNext = !isWhite ? false : (!sidelines.isEmpty || hasMainComment)
        let continuation = renderLine(main.toFen, moveNumber: nextMoveNumber, forceNumber: shouldForceNext)
        visited.remove(main.toFen)

        if !continuation.isEmpty {
            tokens.append(continuation)
        }
        return tokens.joined(separator: " ")
    }

    let body = renderLine(resolvedEntry, moveNumber: 1, forceNumber: true)
    let movetext = body.isEmpty ? "*" : "\(body) *"
    return "\(headers.joined(separator: "\n"))\n\n\(movetext)"
}
