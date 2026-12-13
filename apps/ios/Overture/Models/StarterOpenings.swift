import Foundation
import OvertureCore

public struct StarterOpening: Identifiable, Sendable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let side: Side
    public let pgn: String

    public static let all: [StarterOpening] = [
        StarterOpening(
            id: "ruy-lopez",
            title: "Ruy Lopez — Morphy & Berlin",
            subtitle: "1. e4 e5 2. Nf3 Nc6 3. Bb5",
            side: .white,
            pgn: """
            [Event "Ruy Lopez — Morphy & Berlin"]

            1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 { Morphy Defense: keep the Spanish bishop active on the a2-g8 diagonal. }
            (3... Nf6 4. O-O Nxe4 5. d4 Nd6 6. Bxc6 dxc6 7. dxe5 Nf5 8. Qxd8+ Kxd8 { Berlin Endgame: target Black's kingside pawn majority. })
            4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 *
            """
        ),
        StarterOpening(
            id: "italian-game",
            title: "Italian Game — Giuoco Piano",
            subtitle: "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5",
            side: .white,
            pgn: """
            [Event "Italian Game — Giuoco Piano"]

            1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5
            (3... Nf6 4. d3 Bc5 5. c3 d6 6. O-O O-O)
            4. c3 Nf6 5. d3 d6 6. O-O a6 7. Bb3 Ba7 { Build a classical center and prepare d4 at the right moment. } *
            """
        ),
        StarterOpening(
            id: "sicilian-najdorf",
            title: "Sicilian Najdorf — 6.Be3 & 6.Bg5",
            subtitle: "1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6",
            side: .black,
            pgn: """
            [Event "Sicilian Najdorf"]

            1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6
            6. Be3 (6. Bg5 e6 7. f4 Be7 8. Qf3 h6 9. Bh4 g5 10. fxg5 Nfd7 { Poisoned/Argentine counterplay on the dark squares. })
            6... e5 { English Attack: fight for d5 immediately with ...e5 and ...Be6. } 7. Nb3 Be6 8. f3 Be7 9. Qd2 O-O 10. O-O-O Nbd7 *
            """
        ),
        StarterOpening(
            id: "qgd",
            title: "Queen's Gambit Declined",
            subtitle: "1. d4 d5 2. c4 e6 3. Nc3 Nf6",
            side: .black,
            pgn: """
            [Event "Queen's Gambit Declined"]

            1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5
            (4. cxd5 exd5 5. Bg5 c6 6. e3 Bf5 7. Qf3 Bg6 { Exchange Variation: neutralize White's minority attack. })
            4... Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 { Tartakower system: develop the light-squared bishop via b7 and play ...c5. } *
            """
        ),
    ]
}
