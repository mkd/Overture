import Foundation

public enum Side: String, Codable, Sendable, Hashable, CaseIterable {
    case white
    case black

    public var opposite: Side {
        self == .white ? .black : .white
    }

    public var fenChar: Character {
        self == .white ? "w" : "b"
    }

    public var label: String {
        self == .white ? "White" : "Black"
    }
}

public enum PieceType: String, Codable, Sendable, Hashable, CaseIterable {
    case pawn
    case knight
    case bishop
    case rook
    case queen
    case king

    public var fenLetter: Character {
        switch self {
        case .pawn: return "p"
        case .knight: return "n"
        case .bishop: return "b"
        case .rook: return "r"
        case .queen: return "q"
        case .king: return "k"
        }
    }

    public var sanLetter: String {
        switch self {
        case .pawn: return ""
        case .knight: return "N"
        case .bishop: return "B"
        case .rook: return "R"
        case .queen: return "Q"
        case .king: return "K"
        }
    }

    public var codeLetter: String {
        switch self {
        case .pawn: return "P"
        case .knight: return "N"
        case .bishop: return "B"
        case .rook: return "R"
        case .queen: return "Q"
        case .king: return "K"
        }
    }

    public var uciPromotion: String? {
        switch self {
        case .knight: return "n"
        case .bishop: return "b"
        case .rook: return "r"
        case .queen: return "q"
        case .pawn, .king: return nil
        }
    }

    public init?(fenChar: Character) {
        switch Character(fenChar.lowercased()) {
        case "p": self = .pawn
        case "n": self = .knight
        case "b": self = .bishop
        case "r": self = .rook
        case "q": self = .queen
        case "k": self = .king
        default: return nil
        }
    }
}

public struct Piece: Hashable, Sendable {
    public let side: Side
    public let type: PieceType

    public init(side: Side, type: PieceType) {
        self.side = side
        self.type = type
    }

    public var code: String {
        (side == .white ? "w" : "b") + type.codeLetter
    }

    public var fenChar: Character {
        let ch = type.fenLetter
        return side == .white ? Character(ch.uppercased()) : ch
    }

    public init?(fenChar: Character) {
        guard let type = PieceType(fenChar: fenChar) else { return nil }
        let side: Side = fenChar.isUppercase ? .white : .black
        self.init(side: side, type: type)
    }
}

public struct Square: RawRepresentable, Hashable, Sendable, CaseIterable, Codable {
    public let rawValue: Int

    public init?(rawValue: Int) {
        guard (0..<64).contains(rawValue) else { return nil }
        self.rawValue = rawValue
    }

    public init(file: Int, rank: Int) {
        precondition((0..<8).contains(file) && (0..<8).contains(rank))
        self.rawValue = rank * 8 + file
    }

    public init?(algebraic: String) {
        let lower = algebraic.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let bytes = Array(lower.utf8)
        guard bytes.count == 2 else { return nil }
        let f = Int(bytes[0]) - Int(UInt8(ascii: "a"))
        let r = Int(bytes[1]) - Int(UInt8(ascii: "1"))
        guard (0..<8).contains(f), (0..<8).contains(r) else { return nil }
        self.rawValue = r * 8 + f
    }

    public var file: Int { rawValue % 8 }
    public var rank: Int { rawValue / 8 }

    public var fileChar: Character {
        Character(UnicodeScalar(UInt8(ascii: "a") + UInt8(file)))
    }

    public var rankChar: Character {
        Character(UnicodeScalar(UInt8(ascii: "1") + UInt8(rank)))
    }

    public var algebraic: String {
        String([fileChar, rankChar])
    }

    public var isLight: Bool {
        (file + rank) % 2 == 1
    }

    public static let allCases: [Square] = (0..<64).compactMap(Square.init(rawValue:))

    public static let a1 = Square(file: 0, rank: 0)
    public static let b1 = Square(file: 1, rank: 0)
    public static let c1 = Square(file: 2, rank: 0)
    public static let d1 = Square(file: 3, rank: 0)
    public static let e1 = Square(file: 4, rank: 0)
    public static let f1 = Square(file: 5, rank: 0)
    public static let g1 = Square(file: 6, rank: 0)
    public static let h1 = Square(file: 7, rank: 0)

    public static let a8 = Square(file: 0, rank: 7)
    public static let b8 = Square(file: 1, rank: 7)
    public static let c8 = Square(file: 2, rank: 7)
    public static let d8 = Square(file: 3, rank: 7)
    public static let e8 = Square(file: 4, rank: 7)
    public static let f8 = Square(file: 5, rank: 7)
    public static let g8 = Square(file: 6, rank: 7)
    public static let h8 = Square(file: 7, rank: 7)
}

public struct CastlingRights: OptionSet, Hashable, Sendable {
    public let rawValue: UInt8

    public init(rawValue: UInt8) {
        self.rawValue = rawValue
    }

    public static let whiteKing = CastlingRights(rawValue: 1 << 0)
    public static let whiteQueen = CastlingRights(rawValue: 1 << 1)
    public static let blackKing = CastlingRights(rawValue: 1 << 2)
    public static let blackQueen = CastlingRights(rawValue: 1 << 3)
    public static let all: CastlingRights = [.whiteKing, .whiteQueen, .blackKing, .blackQueen]

    public var fenString: String {
        var out = ""
        if contains(.whiteKing) { out.append("K") }
        if contains(.whiteQueen) { out.append("Q") }
        if contains(.blackKing) { out.append("k") }
        if contains(.blackQueen) { out.append("q") }
        return out.isEmpty ? "-" : out
    }

    public init?(fenField: String) {
        if fenField == "-" {
            self = []
            return
        }
        var rights: CastlingRights = []
        for ch in fenField {
            switch ch {
            case "K": rights.insert(.whiteKing)
            case "Q": rights.insert(.whiteQueen)
            case "k": rights.insert(.blackKing)
            case "q": rights.insert(.blackQueen)
            default: return nil
            }
        }
        self = rights
    }
}

public struct ChessMove: Hashable, Sendable {
    public let from: Square
    public let to: Square
    public let promotion: PieceType?
    public let isCapture: Bool
    public let isEnPassant: Bool
    public let isCastleKingSide: Bool
    public let isCastleQueenSide: Bool

    public init(
        from: Square,
        to: Square,
        promotion: PieceType? = nil,
        isCapture: Bool = false,
        isEnPassant: Bool = false,
        isCastleKingSide: Bool = false,
        isCastleQueenSide: Bool = false
    ) {
        self.from = from
        self.to = to
        self.promotion = promotion
        self.isCapture = isCapture
        self.isEnPassant = isEnPassant
        self.isCastleKingSide = isCastleKingSide
        self.isCastleQueenSide = isCastleQueenSide
    }

    public var uci: String {
        from.algebraic + to.algebraic + (promotion?.uciPromotion ?? "")
    }
}

public struct PlayedMoveInfo: Codable, Hashable, Sendable {
    public let uci: String
    public let san: String
    public let fromFen: String
    public let toFen: String

    public init(uci: String, san: String, fromFen: String, toFen: String) {
        self.uci = uci
        self.san = san
        self.fromFen = fromFen
        self.toFen = toFen
    }
}
