import Foundation

public let START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
public let START_CANONICAL_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"

public enum ChessFenError: Error, LocalizedError, Sendable {
    case invalidFen(String)

    public var errorDescription: String? {
        switch self {
        case .invalidFen(let msg):
            return msg
        }
    }
}

public struct ChessPosition: Hashable, Sendable {
    public private(set) var squares: [Piece?]
    public private(set) var sideToMove: Side
    public private(set) var castling: CastlingRights
    public private(set) var enPassantTarget: Square?
    public private(set) var halfmoveClock: Int
    public private(set) var fullmoveNumber: Int

    public init() {
        self = ChessPosition(fen: START_FEN)!
    }

    public init?(fen: String) {
        let parts = fen
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: { $0.isWhitespace })
            .map(String.init)
        guard parts.count == 4 || parts.count == 6 else { return nil }

        let ranks = parts[0].split(separator: "/", omittingEmptySubsequences: false)
        guard ranks.count == 8 else { return nil }

        var board = [Piece?](repeating: nil, count: 64)
        for (fenRankIdx, rankStr) in ranks.enumerated() {
            let rank = 7 - fenRankIdx
            var file = 0
            for ch in rankStr {
                if let digit = ch.wholeNumberValue, (1...8).contains(digit) {
                    file += digit
                } else if let piece = Piece(fenChar: ch) {
                    guard file < 8 else { return nil }
                    board[rank * 8 + file] = piece
                    file += 1
                } else {
                    return nil
                }
            }
            guard file == 8 else { return nil }
        }

        let side: Side
        if parts[1] == "w" {
            side = .white
        } else if parts[1] == "b" {
            side = .black
        } else {
            return nil
        }

        guard let castling = CastlingRights(fenField: parts[2]) else { return nil }

        let epSquare: Square?
        if parts[3] == "-" {
            epSquare = nil
        } else if let parsedEp = Square(algebraic: parts[3]) {
            epSquare = parsedEp
        } else {
            return nil
        }

        let halfmove = parts.count == 6 ? (Int(parts[4]) ?? -1) : 0
        let fullmove = parts.count == 6 ? (Int(parts[5]) ?? 0) : 1
        guard halfmove >= 0, fullmove >= 1 else { return nil }

        self.squares = board
        self.sideToMove = side
        self.castling = castling
        self.enPassantTarget = epSquare
        self.halfmoveClock = halfmove
        self.fullmoveNumber = fullmove

        // Validate kings exist (1 per side)
        guard kingSquare(for: .white) != nil, kingSquare(for: .black) != nil else {
            return nil
        }
    }

    public subscript(square: Square) -> Piece? {
        get { squares[square.rawValue] }
        set { squares[square.rawValue] = newValue }
    }

    public func boardPlacementField() -> String {
        var rows: [String] = []
        rows.reserveCapacity(8)
        for rank in stride(from: 7, through: 0, by: -1) {
            var row = ""
            var emptyCount = 0
            for file in 0..<8 {
                if let piece = squares[rank * 8 + file] {
                    if emptyCount > 0 {
                        row.append(String(emptyCount))
                        emptyCount = 0
                    }
                    row.append(piece.fenChar)
                } else {
                    emptyCount += 1
                }
            }
            if emptyCount > 0 {
                row.append(String(emptyCount))
            }
            rows.append(row)
        }
        return rows.joined(separator: "/")
    }

    /// 4-field canonical FEN stripping halfmove/fullmove clocks AND phantom en-passant squares.
    public var canonicalFen: String {
        var epField = "-"
        if let ep = enPassantTarget {
            let hasLegalEp = legalMoves().contains(where: { $0.isEnPassant && $0.to == ep })
            if hasLegalEp {
                epField = ep.algebraic
            }
        }
        return "\(boardPlacementField()) \(sideToMove.fenChar) \(effectiveCastlingString()) \(epField)"
    }

    public func fullFen(halfmove: Int? = nil, fullmove: Int? = nil) -> String {
        let epField = enPassantTarget?.algebraic ?? "-"
        return "\(boardPlacementField()) \(sideToMove.fenChar) \(effectiveCastlingString()) \(epField) \(halfmove ?? halfmoveClock) \(fullmove ?? fullmoveNumber)"
    }

    private func effectiveCastlingString() -> String {
        // Mirror chess.js behavior: castling rights match stored rights that remain valid on home squares
        var rights = castling
        if squares[Square.e1.rawValue] != Piece(side: .white, type: .king) {
            rights.remove([.whiteKing, .whiteQueen])
        } else {
            if squares[Square.h1.rawValue] != Piece(side: .white, type: .rook) {
                rights.remove(.whiteKing)
            }
            if squares[Square.a1.rawValue] != Piece(side: .white, type: .rook) {
                rights.remove(.whiteQueen)
            }
        }
        if squares[Square.e8.rawValue] != Piece(side: .black, type: .king) {
            rights.remove([.blackKing, .blackQueen])
        } else {
            if squares[Square.h8.rawValue] != Piece(side: .black, type: .rook) {
                rights.remove(.blackKing)
            }
            if squares[Square.a8.rawValue] != Piece(side: .black, type: .rook) {
                rights.remove(.blackQueen)
            }
        }
        return rights.fenString
    }

    public func kingSquare(for side: Side) -> Square? {
        for idx in 0..<64 {
            if let p = squares[idx], p.side == side, p.type == .king {
                return Square(rawValue: idx)
            }
        }
        return nil
    }

    public var isInCheck: Bool {
        guard let kingSq = kingSquare(for: sideToMove) else { return false }
        return isSquareAttacked(kingSq, by: sideToMove.opposite)
    }

    public func isSquareAttacked(_ target: Square, by attacker: Side) -> Bool {
        let tf = target.file
        let tr = target.rank

        // Pawn attacks
        let pawnSourceRank = attacker == .white ? tr - 1 : tr + 1
        if (0..<8).contains(pawnSourceRank) {
            for df in [-1, 1] {
                let pf = tf + df
                if (0..<8).contains(pf) {
                    if let p = squares[pawnSourceRank * 8 + pf], p.side == attacker, p.type == .pawn {
                        return true
                    }
                }
            }
        }

        // Knight attacks
        let knightDeltas = [(-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)]
        for (df, dr) in knightDeltas {
            let nf = tf + df
            let nr = tr + dr
            if (0..<8).contains(nf), (0..<8).contains(nr) {
                if let p = squares[nr * 8 + nf], p.side == attacker, p.type == .knight {
                    return true
                }
            }
        }

        // King attacks
        for df in -1...1 {
            for dr in -1...1 where df != 0 || dr != 0 {
                let kf = tf + df
                let kr = tr + dr
                if (0..<8).contains(kf), (0..<8).contains(kr) {
                    if let p = squares[kr * 8 + kf], p.side == attacker, p.type == .king {
                        return true
                    }
                }
            }
        }

        // Orthogonal rays (rook, queen)
        let orthoDirs = [(1, 0), (-1, 0), (0, 1), (0, -1)]
        for (df, dr) in orthoDirs {
            var f = tf + df
            var r = tr + dr
            while (0..<8).contains(f), (0..<8).contains(r) {
                if let p = squares[r * 8 + f] {
                    if p.side == attacker && (p.type == .rook || p.type == .queen) {
                        return true
                    }
                    break
                }
                f += df
                r += dr
            }
        }

        // Diagonal rays (bishop, queen)
        let diagDirs = [(1, 1), (1, -1), (-1, 1), (-1, -1)]
        for (df, dr) in diagDirs {
            var f = tf + df
            var r = tr + dr
            while (0..<8).contains(f), (0..<8).contains(r) {
                if let p = squares[r * 8 + f] {
                    if p.side == attacker && (p.type == .bishop || p.type == .queen) {
                        return true
                    }
                    break
                }
                f += df
                r += dr
            }
        }

        return false
    }

    public func legalMoves() -> [ChessMove] {
        var result: [ChessMove] = []
        result.reserveCapacity(40)

        for idx in 0..<64 {
            guard let piece = squares[idx], piece.side == sideToMove else { continue }
            let from = Square(rawValue: idx)!
            var pseudo: [ChessMove] = []

            switch piece.type {
            case .pawn:
                appendPawnMoves(from: from, side: sideToMove, into: &pseudo)
            case .knight:
                let deltas = [(-2, -1), (-2, 1), (-1, -2), (-1, 2), (1, -2), (1, 2), (2, -1), (2, 1)]
                for (df, dr) in deltas {
                    let nf = from.file + df
                    let nr = from.rank + dr
                    guard (0..<8).contains(nf), (0..<8).contains(nr) else { continue }
                    let to = Square(file: nf, rank: nr)
                    if let occupant = self[to] {
                        if occupant.side != sideToMove {
                            pseudo.append(ChessMove(from: from, to: to, isCapture: true))
                        }
                    } else {
                        pseudo.append(ChessMove(from: from, to: to))
                    }
                }
            case .bishop:
                appendSlidingMoves(from: from, dirs: [(1, 1), (1, -1), (-1, 1), (-1, -1)], into: &pseudo)
            case .rook:
                appendSlidingMoves(from: from, dirs: [(1, 0), (-1, 0), (0, 1), (0, -1)], into: &pseudo)
            case .queen:
                appendSlidingMoves(
                    from: from,
                    dirs: [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)],
                    into: &pseudo
                )
            case .king:
                for df in -1...1 {
                    for dr in -1...1 where df != 0 || dr != 0 {
                        let kf = from.file + df
                        let kr = from.rank + dr
                        guard (0..<8).contains(kf), (0..<8).contains(kr) else { continue }
                        let to = Square(file: kf, rank: kr)
                        if let occupant = self[to] {
                            if occupant.side != sideToMove {
                                pseudo.append(ChessMove(from: from, to: to, isCapture: true))
                            }
                        } else {
                            pseudo.append(ChessMove(from: from, to: to))
                        }
                    }
                }
                appendCastlingMoves(from: from, side: sideToMove, into: &pseudo)
            }

            for move in pseudo {
                let next = applyingUnchecked(move)
                if let kingSq = next.kingSquare(for: sideToMove), !next.isSquareAttacked(kingSq, by: sideToMove.opposite) {
                    result.append(move)
                }
            }
        }

        return result
    }

    public func legalMoves(from square: Square) -> [ChessMove] {
        legalMoves().filter { $0.from == square }
    }

    public var isCheckmate: Bool {
        isInCheck && legalMoves().isEmpty
    }

    public var isStalemate: Bool {
        !isInCheck && legalMoves().isEmpty
    }

    private func appendPawnMoves(from: Square, side: Side, into moves: inout [ChessMove]) {
        let dir = side == .white ? 1 : -1
        let startRank = side == .white ? 1 : 6
        let promoRank = side == .white ? 7 : 0
        let promotions: [PieceType] = [.queen, .rook, .bishop, .knight]

        let oneRank = from.rank + dir
        if (0..<8).contains(oneRank) {
            let oneSq = Square(file: from.file, rank: oneRank)
            if self[oneSq] == nil {
                if oneRank == promoRank {
                    for promo in promotions {
                        moves.append(ChessMove(from: from, to: oneSq, promotion: promo))
                    }
                } else {
                    moves.append(ChessMove(from: from, to: oneSq))
                    if from.rank == startRank {
                        let twoSq = Square(file: from.file, rank: from.rank + 2 * dir)
                        if self[twoSq] == nil {
                            moves.append(ChessMove(from: from, to: twoSq))
                        }
                    }
                }
            }

            // Captures
            for df in [-1, 1] {
                let cf = from.file + df
                guard (0..<8).contains(cf) else { continue }
                let capSq = Square(file: cf, rank: oneRank)
                if let targetPiece = self[capSq], targetPiece.side != side {
                    if oneRank == promoRank {
                        for promo in promotions {
                            moves.append(ChessMove(from: from, to: capSq, promotion: promo, isCapture: true))
                        }
                    } else {
                        moves.append(ChessMove(from: from, to: capSq, isCapture: true))
                    }
                } else if enPassantTarget == capSq {
                    let capturedPawnSq = Square(file: cf, rank: from.rank)
                    if let victim = self[capturedPawnSq], victim.side != side, victim.type == .pawn {
                        moves.append(ChessMove(from: from, to: capSq, isCapture: true, isEnPassant: true))
                    }
                }
            }
        }
    }

    private func appendSlidingMoves(from: Square, dirs: [(Int, Int)], into moves: inout [ChessMove]) {
        for (df, dr) in dirs {
            var f = from.file + df
            var r = from.rank + dr
            while (0..<8).contains(f), (0..<8).contains(r) {
                let to = Square(file: f, rank: r)
                if let occupant = self[to] {
                    if occupant.side != sideToMove {
                        moves.append(ChessMove(from: from, to: to, isCapture: true))
                    }
                    break
                } else {
                    moves.append(ChessMove(from: from, to: to))
                }
                f += df
                r += dr
            }
        }
    }

    private func appendCastlingMoves(from: Square, side: Side, into moves: inout [ChessMove]) {
        let enemy = side.opposite
        guard !isSquareAttacked(from, by: enemy) else { return }

        if side == .white && from == .e1 {
            if castling.contains(.whiteKing),
               self[.f1] == nil, self[.g1] == nil,
               self[.h1] == Piece(side: .white, type: .rook),
               !isSquareAttacked(.f1, by: enemy),
               !isSquareAttacked(.g1, by: enemy) {
                moves.append(ChessMove(from: .e1, to: .g1, isCastleKingSide: true))
            }
            if castling.contains(.whiteQueen),
               self[.d1] == nil, self[.c1] == nil, self[.b1] == nil,
               self[.a1] == Piece(side: .white, type: .rook),
               !isSquareAttacked(.d1, by: enemy),
               !isSquareAttacked(.c1, by: enemy) {
                moves.append(ChessMove(from: .e1, to: .c1, isCastleQueenSide: true))
            }
        } else if side == .black && from == .e8 {
            if castling.contains(.blackKing),
               self[.f8] == nil, self[.g8] == nil,
               self[.h8] == Piece(side: .black, type: .rook),
               !isSquareAttacked(.f8, by: enemy),
               !isSquareAttacked(.g8, by: enemy) {
                moves.append(ChessMove(from: .e8, to: .g8, isCastleKingSide: true))
            }
            if castling.contains(.blackQueen),
               self[.d8] == nil, self[.c8] == nil, self[.b8] == nil,
               self[.a8] == Piece(side: .black, type: .rook),
               !isSquareAttacked(.d8, by: enemy),
               !isSquareAttacked(.c8, by: enemy) {
                moves.append(ChessMove(from: .e8, to: .c8, isCastleQueenSide: true))
            }
        }
    }

    private func applyingUnchecked(_ move: ChessMove) -> ChessPosition {
        var next = self
        guard let moving = next[move.from] else { return next }

        let resetClock = moving.type == .pawn || move.isCapture
        next[move.from] = nil

        if move.isEnPassant {
            let victimSq = Square(file: move.to.file, rank: move.from.rank)
            next[victimSq] = nil
        }

        if move.isCastleKingSide {
            if moving.side == .white {
                next[.f1] = next[.h1]
                next[.h1] = nil
            } else {
                next[.f8] = next[.h8]
                next[.h8] = nil
            }
        } else if move.isCastleQueenSide {
            if moving.side == .white {
                next[.d1] = next[.a1]
                next[.a1] = nil
            } else {
                next[.d8] = next[.a8]
                next[.a8] = nil
            }
        }

        if let promo = move.promotion {
            next[move.to] = Piece(side: moving.side, type: promo)
        } else {
            next[move.to] = moving
        }

        // Update castling rights
        if moving.type == .king {
            if moving.side == .white {
                next.castling.remove([.whiteKing, .whiteQueen])
            } else {
                next.castling.remove([.blackKing, .blackQueen])
            }
        }
        if move.from == .h1 || move.to == .h1 { next.castling.remove(.whiteKing) }
        if move.from == .a1 || move.to == .a1 { next.castling.remove(.whiteQueen) }
        if move.from == .h8 || move.to == .h8 { next.castling.remove(.blackKing) }
        if move.from == .a8 || move.to == .a8 { next.castling.remove(.blackQueen) }

        // En-passant target after pawn double push
        if moving.type == .pawn && abs(move.to.rank - move.from.rank) == 2 {
            next.enPassantTarget = Square(file: move.from.file, rank: (move.from.rank + move.to.rank) / 2)
        } else {
            next.enPassantTarget = nil
        }

        next.sideToMove = sideToMove.opposite
        next.halfmoveClock = resetClock ? 0 : halfmoveClock + 1
        if sideToMove == .black {
            next.fullmoveNumber += 1
        }
        return next
    }

    public func san(for move: ChessMove) -> String {
        let next = applyingUnchecked(move)
        let suffix: String
        if next.isCheckmate {
            suffix = "#"
        } else if next.isInCheck {
            suffix = "+"
        } else {
            suffix = ""
        }

        if move.isCastleKingSide { return "O-O" + suffix }
        if move.isCastleQueenSide { return "O-O-O" + suffix }

        guard let piece = self[move.from] else { return move.uci }

        var body = ""
        if piece.type == .pawn {
            if move.isCapture {
                body.append(move.from.fileChar)
                body.append("x")
            }
            body.append(move.to.algebraic)
            if let promo = move.promotion {
                body.append("=")
                body.append(promo.codeLetter)
            }
        } else {
            body.append(piece.type.sanLetter)
            let ambiguous = legalMoves().filter {
                $0.to == move.to &&
                $0.from != move.from &&
                self[$0.from]?.type == piece.type
            }
            if !ambiguous.isEmpty {
                let sameFile = ambiguous.contains(where: { $0.from.file == move.from.file })
                let sameRank = ambiguous.contains(where: { $0.from.rank == move.from.rank })
                if !sameFile {
                    body.append(move.from.fileChar)
                } else if !sameRank {
                    body.append(move.from.rankChar)
                } else {
                    body.append(move.from.algebraic)
                }
            }
            if move.isCapture {
                body.append("x")
            }
            body.append(move.to.algebraic)
        }

        return body + suffix
    }

    public func apply(_ rawInput: String) -> (position: ChessPosition, info: PlayedMoveInfo)? {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let allLegal = legalMoves()
        let lower = trimmed.lowercased()

        // Try UCI first if matches pattern
        let matched: ChessMove?
        if lower.count == 4 || lower.count == 5,
           let direct = allLegal.first(where: { $0.uci == lower }) {
            matched = direct
        } else {
            // Try exact SAN, then normalized SAN (handles 0-0 -> O-O and strips check/+/#/!/? suffixes)
            if let exactSan = allLegal.first(where: { san(for: $0) == trimmed }) {
                matched = exactSan
            } else {
                let norm = Self.normalizeSanForLookup(trimmed)
                matched = allLegal.first(where: { Self.normalizeSanForLookup(san(for: $0)) == norm })
            }
        }

        guard let move = matched else { return nil }
        return apply(move: move)
    }

    public func apply(move: ChessMove) -> (position: ChessPosition, info: PlayedMoveInfo)? {
        let allLegal = legalMoves()
        guard let legal = allLegal.first(where: { $0.from == move.from && $0.to == move.to && $0.promotion == move.promotion }) else {
            return nil
        }
        let fromFen = canonicalFen
        let sanStr = san(for: legal)
        let next = applyingUnchecked(legal)
        let info = PlayedMoveInfo(
            uci: legal.uci,
            san: sanStr,
            fromFen: fromFen,
            toFen: next.canonicalFen
        )
        return (next, info)
    }

    public func apply(from: Square, to: Square, promotion: PieceType? = nil) -> (position: ChessPosition, info: PlayedMoveInfo)? {
        let candidates = legalMoves(from: from).filter { $0.to == to }
        if candidates.isEmpty { return nil }
        if candidates.count == 1 && candidates[0].promotion == nil {
            return apply(move: candidates[0])
        }
        let targetPromo = promotion ?? .queen
        guard let promoMove = candidates.first(where: { $0.promotion == targetPromo }) else { return nil }
        return apply(move: promoMove)
    }

    public func requiresPromotion(from: Square, to: Square) -> Bool {
        legalMoves(from: from).contains(where: { $0.to == to && $0.promotion != nil })
    }

    private static func normalizeSanForLookup(_ raw: String) -> String {
        var s = raw
            .replacingOccurrences(of: "0-0-0", with: "O-O-O")
            .replacingOccurrences(of: "0-0", with: "O-O")
            .replacingOccurrences(of: "+", with: "")
            .replacingOccurrences(of: "#", with: "")
        while let last = s.last, last == "!" || last == "?" {
            s.removeLast()
        }
        return s
    }
}

public func toCanonicalFen(_ fen: String) throws -> String {
    guard let pos = ChessPosition(fen: fen) else {
        throw ChessFenError.invalidFen("Invalid FEN string: \"\(fen)\"")
    }
    return pos.canonicalFen
}

public func toFullFen(_ fen: String, halfmove: Int = 0, fullmove: Int = 1) throws -> String {
    guard let pos = ChessPosition(fen: fen) else {
        throw ChessFenError.invalidFen("Invalid FEN string: \"\(fen)\"")
    }
    return pos.fullFen(halfmove: halfmove, fullmove: fullmove)
}

public func sideToMove(_ fen: String) throws -> Side {
    let parts = fen
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .split(whereSeparator: { $0.isWhitespace })
    guard parts.count >= 2 else {
        throw ChessFenError.invalidFen("Invalid side to move in FEN: \"\(fen)\"")
    }
    if parts[1] == "w" { return .white }
    if parts[1] == "b" { return .black }
    throw ChessFenError.invalidFen("Invalid side to move in FEN: \"\(fen)\"")
}

public func isPlayerTurn(fen: String, repertoireSide: Side) -> Bool {
    (try? sideToMove(fen)) == repertoireSide
}

public func applyMove(fen: String, move: String) -> PlayedMoveInfo? {
    guard let pos = ChessPosition(fen: fen) else { return nil }
    return pos.apply(move)?.info
}
