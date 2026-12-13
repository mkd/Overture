import SwiftUI
import OvertureCore

public struct BoardOverlayArrow: Identifiable, Hashable, Sendable {
    public enum ColorStyle: String, Sendable {
        case brass
        case brassMuted
        case sage
        case crimson
        case engine
    }

    public let from: String
    public let to: String
    public let style: ColorStyle

    public var id: String { "\(from)-\(to)-\(style.rawValue)" }

    public init(from: String, to: String, style: ColorStyle = .brass) {
        self.from = from
        self.to = to
        self.style = style
    }
}

private struct PendingPromotion: Identifiable {
    let id = UUID()
    let from: Square
    let to: Square
    let side: Side
}

private struct DragState {
    let fromSquare: Square
    let piece: Piece
    var location: CGPoint
    var hoveredSquare: Square?
}

public struct ChessboardView: View {
    public let fen: String
    public let orientation: Side
    public var pieceStyle: PieceStyle = .classic
    public var boardPreset: BoardPreset = .walnut
    public var interactive: Bool = true
    public var lastMove: (from: String, to: String)? = nil
    public var arrows: [BoardOverlayArrow] = []
    public var lineCompleteSquare: String? = nil
    public var shakeSquare: String? = nil
    public var onMove: ((_ from: Square, _ to: Square, _ promotion: PieceType?) -> Void)? = nil
    public var onDragDenied: (() -> Void)? = nil

    @Environment(\.overturePalette) private var palette

    @State private var selectedSquare: Square?
    @State private var pendingPromotion: PendingPromotion?
    @State private var dragState: DragState?
    @State private var previousSquares: [Piece?]?
    @State private var previousFenRendered: String = ""
    @State private var suppressNextGlide = false
    @State private var glideOffsets: [Int: CGSize] = [:]
    @State private var shakePhase: CGFloat = 0
    @State private var pulseScale: CGFloat = 0.85
    @State private var pulseOpacity: Double = 0.0

    public init(
        fen: String,
        orientation: Side = .white,
        pieceStyle: PieceStyle = .classic,
        boardPreset: BoardPreset = .walnut,
        interactive: Bool = true,
        lastMove: (from: String, to: String)? = nil,
        arrows: [BoardOverlayArrow] = [],
        lineCompleteSquare: String? = nil,
        shakeSquare: String? = nil,
        onMove: ((_ from: Square, _ to: Square, _ promotion: PieceType?) -> Void)? = nil,
        onDragDenied: (() -> Void)? = nil
    ) {
        self.fen = fen
        self.orientation = orientation
        self.pieceStyle = pieceStyle
        self.boardPreset = boardPreset
        self.interactive = interactive
        self.lastMove = lastMove
        self.arrows = arrows
        self.lineCompleteSquare = lineCompleteSquare
        self.shakeSquare = shakeSquare
        self.onMove = onMove
        self.onDragDenied = onDragDenied
    }

    private var position: ChessPosition {
        ChessPosition(fen: fen) ?? ChessPosition()
    }

    private var legalFromSelected: [ChessMove] {
        guard let sel = selectedSquare else { return [] }
        return position.legalMoves(from: sel)
    }

    private func squareForGrid(row: Int, col: Int) -> Square {
        let rank = orientation == .white ? (7 - row) : row
        let file = orientation == .white ? col : (7 - col)
        return Square(file: file, rank: rank)
    }

    private func gridCoords(for square: Square) -> (row: Int, col: Int) {
        let row = orientation == .white ? (7 - square.rank) : square.rank
        let col = orientation == .white ? square.file : (7 - square.file)
        return (row, col)
    }

    private func squareCenter(for square: Square, squareSize: CGFloat) -> CGPoint {
        let (row, col) = gridCoords(for: square)
        return CGPoint(
            x: (CGFloat(col) + 0.5) * squareSize,
            y: (CGFloat(row) + 0.5) * squareSize
        )
    }

    private func squareAtPoint(_ pt: CGPoint, boardSize: CGFloat) -> Square? {
        guard pt.x >= 0, pt.y >= 0, pt.x < boardSize, pt.y < boardSize else { return nil }
        let sqSize = boardSize / 8.0
        let col = min(7, max(0, Int(pt.x / sqSize)))
        let row = min(7, max(0, Int(pt.y / sqSize)))
        return squareForGrid(row: row, col: col)
    }

    public var body: some View {
        GeometryReader { geo in
            let sideLength = min(geo.size.width, geo.size.height)
            let sqSize = sideLength / 8.0
            let pos = position
            let kingInCheckSq: Square? = pos.isInCheck ? pos.kingSquare(for: pos.sideToMove) : nil
            let legalTargets = Set(legalFromSelected.map(\.to))

            ZStack(alignment: .topLeading) {
                // 1. Flat 8x8 Board Squares
                VStack(spacing: 0) {
                    ForEach(0..<8, id: \.self) { row in
                        HStack(spacing: 0) {
                            ForEach(0..<8, id: \.self) { col in
                                let sq = squareForGrid(row: row, col: col)
                                let alg = sq.algebraic
                                let isLast = lastMove?.from.lowercased() == alg || lastMove?.to.lowercased() == alg
                                let isSelected = selectedSquare == sq
                                let isHovered = dragState?.hoveredSquare == sq
                                let isLineComplete = lineCompleteSquare?.lowercased() == alg
                                let isShaking = shakeSquare?.lowercased() == alg
                                let isLegalTarget = legalTargets.contains(sq)
                                let isOccupied = pos[sq] != nil

                                ZStack {
                                    // Solid square fill (zero blur)
                                    (sq.isLight ? boardPreset.lightSquare : boardPreset.darkSquare)

                                    if isLast {
                                        Color(hex: 0xC9A96E, opacity: 0.34)
                                    }
                                    if isSelected {
                                        Color(hex: 0xC9A96E, opacity: 0.48)
                                    }
                                    if isLineComplete {
                                        palette.sage.opacity(0.45)
                                    }
                                    if isShaking {
                                        palette.crimson.opacity(0.42)
                                    }
                                    if kingInCheckSq == sq {
                                        RadialGradient(
                                            colors: [Color(hex: 0xD94848, opacity: 0.85), Color(hex: 0xD94848, opacity: 0.0)],
                                            center: .center,
                                            startRadius: 2,
                                            endRadius: sqSize * 0.52
                                        )
                                    }
                                    if isHovered && isLegalTarget {
                                        RoundedRectangle(cornerRadius: 4)
                                            .strokeBorder(Color(hex: 0xF4F3EF, opacity: 0.8), lineWidth: 2.5)
                                            .padding(2)
                                    }

                                    // Line Complete Pulse Ring
                                    if isLineComplete {
                                        RoundedRectangle(cornerRadius: 6)
                                            .stroke(palette.sage, lineWidth: 3)
                                            .scaleEffect(pulseScale)
                                            .opacity(pulseOpacity)
                                    }

                                    // File/Rank Coordinates on edge squares
                                    if row == 7 {
                                        Text(String(sq.fileChar))
                                            .font(.system(size: max(8, sqSize * 0.19), weight: .semibold))
                                            .foregroundStyle((sq.isLight ? boardPreset.darkSquare : boardPreset.lightSquare).opacity(0.9))
                                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                                            .padding(2)
                                    }
                                    if col == 0 {
                                        Text(String(sq.rankChar))
                                            .font(.system(size: max(8, sqSize * 0.19), weight: .semibold))
                                            .foregroundStyle((sq.isLight ? boardPreset.darkSquare : boardPreset.lightSquare).opacity(0.9))
                                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                                            .padding(2)
                                    }

                                    // Piece
                                    if let piece = pos[sq], dragState?.fromSquare != sq {
                                        let offset = glideOffsets[sq.rawValue] ?? .zero
                                        ChessPieceView(piece: piece, pieceStyle: pieceStyle)
                                            .padding(sqSize * 0.07)
                                            .offset(
                                                x: offset.width + (isShaking ? shakePhase * 6 : 0),
                                                y: offset.height
                                            )
                                    }

                                    // Legal move indicators
                                    if isLegalTarget {
                                        if isOccupied {
                                            Circle()
                                                .strokeBorder(Color.black.opacity(0.26), lineWidth: max(2.5, sqSize * 0.09))
                                                .padding(sqSize * 0.08)
                                        } else {
                                            Circle()
                                                .fill(Color.black.opacity(0.22))
                                                .frame(width: sqSize * 0.28, height: sqSize * 0.28)
                                        }
                                    }
                                }
                                .frame(width: sqSize, height: sqSize)
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    handleSquareTap(sq, in: pos)
                                }
                            }
                        }
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .strokeBorder(palette.hairline, lineWidth: 1)
                )

                // 2. Directional Arrows Overlay
                if !arrows.isEmpty {
                    Canvas { ctx, canvasSize in
                        let canvasSq = canvasSize.width / 8.0
                        for arrow in arrows {
                            guard let fromSq = Square(algebraic: arrow.from),
                                  let toSq = Square(algebraic: arrow.to),
                                  fromSq != toSq else { continue }
                            let p1 = squareCenter(for: fromSq, squareSize: canvasSq)
                            let p2 = squareCenter(for: toSq, squareSize: canvasSq)
                            drawArrow(in: &ctx, from: p1, to: p2, squareSize: canvasSq, style: arrow.style)
                        }
                    }
                    .allowsHitTesting(false)
                }

                // 3. Lifted Dragged Piece
                if let drag = dragState {
                    ChessPieceView(piece: drag.piece, pieceStyle: pieceStyle)
                        .frame(width: sqSize * 1.16, height: sqSize * 1.16)
                        .shadow(color: .black.opacity(0.35), radius: 8, y: 4)
                        .position(
                            x: min(max(drag.location.x, sqSize * 0.2), sideLength - sqSize * 0.2),
                            y: min(max(drag.location.y - sqSize * 0.24, sqSize * 0.2), sideLength - sqSize * 0.2)
                        )
                        .allowsHitTesting(false)
                }

                // 4. Inline Promotion Overlay
                if let promo = pendingPromotion {
                    promotionOverlay(for: promo, boardSize: sideLength, sqSize: sqSize)
                }
            }
            .frame(width: sideLength, height: sideLength)
            .coordinateSpace(name: "boardSpace")
            .simultaneousGesture(
                DragGesture(minimumDistance: 6, coordinateSpace: .named("boardSpace"))
                    .onChanged { value in
                        guard interactive, pendingPromotion == nil else { return }
                        if dragState == nil {
                            guard let startSq = squareAtPoint(value.startLocation, boardSize: sideLength),
                                  let piece = pos[startSq],
                                  piece.side == pos.sideToMove else {
                                if let startSq = squareAtPoint(value.startLocation, boardSize: sideLength),
                                   pos[startSq] != nil {
                                    onDragDenied?()
                                }
                                return
                            }
                            selectedSquare = startSq
                            dragState = DragState(
                                fromSquare: startSq,
                                piece: piece,
                                location: value.location,
                                hoveredSquare: squareAtPoint(value.location, boardSize: sideLength)
                            )
                        } else {
                            dragState?.location = value.location
                            dragState?.hoveredSquare = squareAtPoint(value.location, boardSize: sideLength)
                        }
                    }
                    .onEnded { value in
                        guard let currentDrag = dragState else { return }
                        dragState = nil
                        guard let dropSq = squareAtPoint(value.location, boardSize: sideLength),
                              dropSq != currentDrag.fromSquare else {
                            return
                        }
                        let isLegalDrop = pos.legalMoves(from: currentDrag.fromSquare).contains(where: { $0.to == dropSq })
                        guard isLegalDrop else {
                            selectedSquare = nil
                            return
                        }
                        selectedSquare = nil
                        if pos.requiresPromotion(from: currentDrag.fromSquare, to: dropSq),
                           let moving = pos[currentDrag.fromSquare] {
                            pendingPromotion = PendingPromotion(from: currentDrag.fromSquare, to: dropSq, side: moving.side)
                        } else {
                            suppressNextGlide = true
                            onMove?(currentDrag.fromSquare, dropSq, nil)
                        }
                    }
            )
            .onChange(of: fen) { _, newFen in
                selectedSquare = nil
                pendingPromotion = nil
                dragState = nil
                animatePieceTransition(newFen: newFen, squareSize: sqSize)
            }
            .onAppear {
                previousSquares = position.squares
                previousFenRendered = fen
            }
            .onChange(of: shakeSquare) { _, newVal in
                guard newVal != nil else { return }
                withAnimation(.easeInOut(duration: 0.06).repeatCount(4, autoreverses: true)) {
                    shakePhase = 1
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) {
                    shakePhase = 0
                }
            }
            .onChange(of: lineCompleteSquare) { _, newVal in
                guard newVal != nil else {
                    pulseOpacity = 0
                    pulseScale = 0.85
                    return
                }
                pulseScale = 0.85
                pulseOpacity = 0.95
                withAnimation(.easeOut(duration: 0.7)) {
                    pulseScale = 1.45
                    pulseOpacity = 0.0
                }
            }
        }
        .aspectRatio(1, contentMode: .fit)
    }

    private func handleSquareTap(_ sq: Square, in pos: ChessPosition) {
        guard interactive else { return }
        if pendingPromotion != nil {
            pendingPromotion = nil
            return
        }

        if let sel = selectedSquare {
            if sel == sq {
                selectedSquare = nil
                return
            }
            let matching = pos.legalMoves(from: sel).filter { $0.to == sq }
            if !matching.isEmpty {
                selectedSquare = nil
                if pos.requiresPromotion(from: sel, to: sq), let moving = pos[sel] {
                    pendingPromotion = PendingPromotion(from: sel, to: sq, side: moving.side)
                } else {
                    onMove?(sel, sq, nil)
                }
                return
            }
        }

        if let piece = pos[sq], piece.side == pos.sideToMove {
            selectedSquare = sq
        } else {
            selectedSquare = nil
        }
    }

    @ViewBuilder
    private func promotionOverlay(for promo: PendingPromotion, boardSize: CGFloat, sqSize: CGFloat) -> some View {
        let (_, col) = gridCoords(for: promo.to)
        let promos: [PieceType] = [.queen, .rook, .bishop, .knight]
        let xPos = CGFloat(col) * sqSize
        let fromTop = gridCoords(for: promo.to).row == 0

        ZStack(alignment: .topLeading) {
            Color.black.opacity(0.35)
                .frame(width: boardSize, height: boardSize)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .onTapGesture {
                    pendingPromotion = nil
                }

            VStack(spacing: 0) {
                ForEach(fromTop ? promos : promos.reversed(), id: \.self) { type in
                    Button {
                        let req = promo
                        pendingPromotion = nil
                        onMove?(req.from, req.to, type)
                    } label: {
                        ChessPieceView(piece: Piece(side: promo.side, type: type), pieceStyle: pieceStyle)
                            .frame(width: sqSize, height: sqSize)
                            .background(palette.elevated)
                            .overlay(Rectangle().strokeBorder(palette.hairline, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .shadow(color: .black.opacity(0.4), radius: 10, y: 4)
            .offset(
                x: xPos,
                y: fromTop ? 0 : (boardSize - sqSize * 4)
            )
        }
    }

    private func animatePieceTransition(newFen: String, squareSize: CGFloat) {
        let nextPos = ChessPosition(fen: newFen) ?? ChessPosition()
        let nextSquares = nextPos.squares
        defer {
            previousSquares = nextSquares
            previousFenRendered = newFen
        }

        if suppressNextGlide {
            suppressNextGlide = false
            glideOffsets = [:]
            return
        }

        guard let prev = previousSquares, previousFenRendered != newFen else { return }

        var appeared: [Square] = []
        var disappeared: [Square] = []
        for idx in 0..<64 {
            let oldP = prev[idx]
            let newP = nextSquares[idx]
            if oldP != newP {
                if newP != nil { appeared.append(Square(rawValue: idx)!) }
                if oldP != nil { disappeared.append(Square(rawValue: idx)!) }
            }
        }

        // Only animate coherent moves (1-4 squares changing: normal move, capture, castle, promotion)
        guard appeared.count >= 1 && appeared.count <= 3 && disappeared.count <= 3 else {
            glideOffsets = [:]
            return
        }

        var usedSources: Set<Square> = []
        var offsets: [Int: CGSize] = [:]

        for dest in appeared {
            guard let newPiece = nextSquares[dest.rawValue] else { continue }
            var bestSrc: Square?
            var bestDist = Int.max
            for src in disappeared where !usedSources.contains(src) {
                guard let oldPiece = prev[src.rawValue] else { continue }
                let sameOrPromoted = oldPiece == newPiece || (oldPiece.side == newPiece.side && oldPiece.type == .pawn)
                if sameOrPromoted {
                    let dist = abs(dest.file - src.file) + abs(dest.rank - src.rank)
                    if dist < bestDist {
                        bestDist = dist
                        bestSrc = src
                    }
                }
            }
            if let src = bestSrc {
                usedSources.insert(src)
                let (destRow, destCol) = gridCoords(for: dest)
                let (srcRow, srcCol) = gridCoords(for: src)
                offsets[dest.rawValue] = CGSize(
                    width: CGFloat(srcCol - destCol) * squareSize,
                    height: CGFloat(srcRow - destRow) * squareSize
                )
            }
        }

        guard !offsets.isEmpty else {
            glideOffsets = [:]
            return
        }

        glideOffsets = offsets
        withAnimation(.easeOut(duration: 0.21)) {
            glideOffsets = [:]
        }
    }

    private func drawArrow(
        in context: inout GraphicsContext,
        from start: CGPoint,
        to end: CGPoint,
        squareSize: CGFloat,
        style: BoardOverlayArrow.ColorStyle
    ) {
        let dx = end.x - start.x
        let dy = end.y - start.y
        let dist = hypot(dx, dy)
        guard dist > 1 else { return }

        let ux = dx / dist
        let uy = dy / dist
        let perpX = -uy
        let perpY = ux

        let headLen = squareSize * 0.34
        let headWidth = squareSize * 0.25
        let shaftHalfWidth = squareSize * 0.085
        let trimStart = squareSize * 0.14
        let shaftStart = CGPoint(x: start.x + ux * trimStart, y: start.y + uy * trimStart)
        let shaftEnd = CGPoint(x: end.x - ux * headLen * 0.82, y: end.y - uy * headLen * 0.82)
        let tip = end

        var path = Path()
        path.move(to: CGPoint(x: shaftStart.x + perpX * shaftHalfWidth, y: shaftStart.y + perpY * shaftHalfWidth))
        path.addLine(to: CGPoint(x: shaftEnd.x + perpX * shaftHalfWidth, y: shaftEnd.y + perpY * shaftHalfWidth))
        path.addLine(to: CGPoint(x: shaftEnd.x + perpX * headWidth, y: shaftEnd.y + perpY * headWidth))
        path.addLine(to: tip)
        path.addLine(to: CGPoint(x: shaftEnd.x - perpX * headWidth, y: shaftEnd.y - perpY * headWidth))
        path.addLine(to: CGPoint(x: shaftEnd.x - perpX * shaftHalfWidth, y: shaftEnd.y - perpY * shaftHalfWidth))
        path.addLine(to: CGPoint(x: shaftStart.x - perpX * shaftHalfWidth, y: shaftStart.y - perpY * shaftHalfWidth))
        path.closeSubpath()

        let arrowColor: Color
        switch style {
        case .brass: arrowColor = palette.accent.opacity(0.86)
        case .brassMuted: arrowColor = palette.accent.opacity(0.48)
        case .sage: arrowColor = palette.sage.opacity(0.80)
        case .crimson: arrowColor = palette.crimson.opacity(0.86)
        case .engine: arrowColor = Color(hex: 0x7EA8F8, opacity: 0.80)
        }

        context.fill(path, with: .color(arrowColor))
    }
}
