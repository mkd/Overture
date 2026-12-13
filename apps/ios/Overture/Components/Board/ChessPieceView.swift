import SwiftUI
import OvertureCore

public struct ChessPieceView: View {
    public let piece: Piece
    public let pieceStyle: PieceStyle

    public init(piece: Piece, pieceStyle: PieceStyle) {
        self.piece = piece
        self.pieceStyle = pieceStyle
    }

    public var body: some View {
        let pal = PieceVisualPalette.resolve(isWhite: piece.side == .white, style: pieceStyle)
        Canvas { context, size in
            let s = min(size.width, size.height) / 45.0
            let dx = (size.width - 45.0 * s) / 2.0
            let dy = (size.height - 45.0 * s) / 2.0
            context.translateBy(x: dx, y: dy)

            let strokeStyle = StrokeStyle(
                lineWidth: pal.strokeWidth * s,
                lineCap: .round,
                lineJoin: .round
            )
            let monoStroke = StrokeStyle(
                lineWidth: 1.5 * s,
                lineCap: .round,
                lineJoin: .round
            )
            let detailWidth = (pieceStyle == .neo ? 1.05 : 1.25) * s
            let detailStyle = StrokeStyle(
                lineWidth: detailWidth,
                lineCap: .round,
                lineJoin: .round
            )

            func drawShape(_ d: String, fill: Color? = pal.fill, stroke: Color? = pal.stroke, customStroke: StrokeStyle? = nil) {
                let path = SVGPathParser.parse(d, scale: s)
                if let fill {
                    context.fill(path, with: .color(fill))
                }
                if let stroke {
                    context.stroke(path, with: .color(stroke), style: customStroke ?? strokeStyle)
                }
            }

            func drawCircle(cx: CGFloat, cy: CGFloat, r: CGFloat, fill: Color? = pal.fill, stroke: Color? = pal.stroke, customStroke: StrokeStyle? = nil) {
                let rect = CGRect(x: (cx - r) * s, y: (cy - r) * s, width: r * 2 * s, height: r * 2 * s)
                let path = Path(ellipseIn: rect)
                if let fill {
                    context.fill(path, with: .color(fill))
                }
                if let stroke {
                    context.stroke(path, with: .color(stroke), style: customStroke ?? strokeStyle)
                }
            }

            if pieceStyle == .mono {
                switch piece.type {
                case .pawn:
                    drawCircle(cx: 22.5, cy: 14, r: 5, customStroke: monoStroke)
                    drawShape("M16 33l3.2-11.5h6.6L29 33z", customStroke: monoStroke)
                    let base = Path(roundedRect: CGRect(x: 12 * s, y: 33 * s, width: 21 * s, height: 5 * s), cornerRadius: 2.5 * s)
                    context.fill(base, with: .color(pal.fill))
                    context.stroke(base, with: .color(pal.stroke), style: monoStroke)
                case .rook:
                    drawShape("M13 10h4v3h3.5v-3h4v3H28v-3h4v7l-2.5 2.5v13H15.5v-13L13 17z", customStroke: monoStroke)
                    let base = Path(roundedRect: CGRect(x: 11 * s, y: 32.5 * s, width: 23 * s, height: 5.5 * s), cornerRadius: 2 * s)
                    context.fill(base, with: .color(pal.fill))
                    context.stroke(base, with: .color(pal.stroke), style: monoStroke)
                    drawShape("M16 18.5L29 18.5", fill: nil, stroke: pal.detail, customStroke: StrokeStyle(lineWidth: 1.3 * s, lineCap: .round))
                case .knight:
                    drawShape("M16 33c.5-8 5-10 4-15-2.5 1-5 2.2-7.5 1.8-.8-2.2.8-5.5 3.5-8.5l2-3.5 3.5 2.2C28 10 34 16.5 33 33z", customStroke: monoStroke)
                    let base = Path(roundedRect: CGRect(x: 11 * s, y: 33 * s, width: 23 * s, height: 5 * s), cornerRadius: 2 * s)
                    context.fill(base, with: .color(pal.fill))
                    context.stroke(base, with: .color(pal.stroke), style: monoStroke)
                    drawCircle(cx: 17.5, cy: 14.5, r: 1.1, fill: pal.detail, stroke: nil)
                case .bishop:
                    drawCircle(cx: 22.5, cy: 8.5, r: 2.2, customStroke: monoStroke)
                    drawShape("M22.5 11.5c-5.5 3.5-8 9.5-5.5 16l2.2 5.5h6.6l2.2-5.5c2.5-6.5 0-12.5-5.5-16z", customStroke: monoStroke)
                    drawShape("M19 22.5L26 17.5", fill: nil, stroke: pal.detail, customStroke: StrokeStyle(lineWidth: 1.6 * s, lineCap: .round))
                    let base = Path(roundedRect: CGRect(x: 11 * s, y: 33 * s, width: 23 * s, height: 5 * s), cornerRadius: 2 * s)
                    context.fill(base, with: .color(pal.fill))
                    context.stroke(base, with: .color(pal.stroke), style: monoStroke)
                case .queen:
                    drawCircle(cx: 10.5, cy: 13, r: 2, customStroke: monoStroke)
                    drawCircle(cx: 22.5, cy: 9.5, r: 2.2, customStroke: monoStroke)
                    drawCircle(cx: 34.5, cy: 13, r: 2, customStroke: monoStroke)
                    drawShape("M11 15.5l5.5 10 6-13.5 6 13.5 5.5-10-3 17.5H14z", customStroke: monoStroke)
                    let base = Path(roundedRect: CGRect(x: 11 * s, y: 33 * s, width: 23 * s, height: 5 * s), cornerRadius: 2 * s)
                    context.fill(base, with: .color(pal.fill))
                    context.stroke(base, with: .color(pal.stroke), style: monoStroke)
                case .king:
                    drawShape("M22.5 6.5v6M19.5 9.5h6", fill: nil, stroke: pal.detail, customStroke: StrokeStyle(lineWidth: 2 * s, lineCap: .round))
                    drawShape("M13 21.5c0-4.2 3.4-7 7-7 1.4 0 2 .6 2.5 1.3.5-.7 1.1-1.3 2.5-1.3 3.6 0 7 2.8 7 7 0 4.5-3.5 8-3.5 11.5h-12c0-3.5-3.5-7-3.5-11.5z", customStroke: monoStroke)
                    let base = Path(roundedRect: CGRect(x: 11 * s, y: 33 * s, width: 23 * s, height: 5 * s), cornerRadius: 2 * s)
                    context.fill(base, with: .color(pal.fill))
                    context.stroke(base, with: .color(pal.stroke), style: monoStroke)
                }
                return
            }

            switch piece.type {
            case .pawn:
                drawShape("M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z")
                if pieceStyle == .merida {
                    drawShape("M14.5 36.5h16", fill: nil, stroke: pal.detail, customStroke: StrokeStyle(lineWidth: 1.3 * s, lineCap: .round))
                }
            case .rook:
                drawShape("M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5")
                drawShape("M34 14l-3 3H14l-3-3")
                drawShape("M31 17v12.5H14V17")
                drawShape("M31 29.5l1.5 2.5h-20l1.5-2.5")
                if pieceStyle != .neo {
                    drawShape("M14 16.5h17", fill: nil, stroke: pal.detail, customStroke: detailStyle)
                }
            case .knight:
                drawShape("M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21")
                drawShape("M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3")
                drawCircle(cx: 15, cy: 15.5, r: 0.95, fill: pal.detail, stroke: nil)
                if pieceStyle != .neo {
                    drawShape("M10.5 25.5c-.3 1.2-.2 2.4.5 3", fill: nil, stroke: pal.detail, customStroke: detailStyle)
                }
            case .bishop:
                drawShape("M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z")
                drawShape("M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z")
                drawCircle(cx: 22.5, cy: 8, r: 2.3)
                drawShape(
                    pieceStyle == .neo ? "M20 18h5M22.5 15.5v5" : "M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5",
                    fill: nil,
                    stroke: pal.detail,
                    customStroke: detailStyle
                )
            case .queen:
                drawCircle(cx: 6, cy: 12, r: 2.2)
                drawCircle(cx: 14, cy: 9, r: 2.2)
                drawCircle(cx: 22.5, cy: 8, r: 2.2)
                drawCircle(cx: 31, cy: 9, r: 2.2)
                drawCircle(cx: 39, cy: 12, r: 2.2)
                drawShape("M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z")
                drawShape("M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z")
                if pieceStyle != .neo {
                    drawShape("M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0", fill: nil, stroke: pal.detail, customStroke: detailStyle)
                }
            case .king:
                drawShape("M22.5 11.63V6M20 8h5")
                drawShape("M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5")
                drawShape("M12.5 37c5.5 3.5 14.5 3.5 20 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-2.5-7.5-12-10.5-16-4-3 6 6 10.5 6 10.5v7z")
                if pieceStyle != .neo {
                    drawShape("M12.5 30c5.5-3 14.5-3 20 0m-20 3.5c5.5-3 14.5-3 20 0m-20 3.5c5.5-3 14.5-3 20 0", fill: nil, stroke: pal.detail, customStroke: detailStyle)
                }
            }
        }
        .allowsHitTesting(false)
    }
}
