import SwiftUI
import OvertureCore

public func formatEvalScore(cp: Int?, mate: Int?) -> String {
    if let mate {
        return mate > 0 ? "M\(mate)" : "-M\(abs(mate))"
    }
    guard let cp else { return "0.0" }
    let pawns = Double(cp) / 100.0
    if pawns > 0.05 {
        return String(format: "+%.1f", pawns)
    }
    if pawns < -0.05 {
        return String(format: "%.1f", pawns)
    }
    return "0.0"
}

public func computeWhiteAdvantageRatio(cp: Int?, mate: Int?) -> Double {
    if let mate {
        return mate > 0 ? 0.97 : 0.03
    }
    guard let cp else { return 0.5 }
    let clamped = min(max(Double(cp) / 100.0, -8.0), 8.0)
    return 0.5 + 0.45 * tanh(clamped * 0.35)
}

public struct EvalBarView: View {
    public let scoreWhiteCp: Int?
    public let scoreWhiteMate: Int?
    public let orientation: Side
    public var vertical: Bool = true

    @Environment(\.overturePalette) private var palette

    public init(
        scoreWhiteCp: Int?,
        scoreWhiteMate: Int?,
        orientation: Side,
        vertical: Bool = true
    ) {
        self.scoreWhiteCp = scoreWhiteCp
        self.scoreWhiteMate = scoreWhiteMate
        self.orientation = orientation
        self.vertical = vertical
    }

    public var body: some View {
        let whiteRatio = computeWhiteAdvantageRatio(cp: scoreWhiteCp, mate: scoreWhiteMate)
        let label = formatEvalScore(cp: scoreWhiteCp, mate: scoreWhiteMate)

        if vertical {
            GeometryReader { geo in
                ZStack(alignment: orientation == .white ? .bottom : .top) {
                    Color(hex: 0x1D1F25)
                    Rectangle()
                        .fill(Color(hex: 0xECEAE2))
                        .frame(height: max(6, geo.size.height * whiteRatio))
                        .animation(.easeOut(duration: 0.3), value: whiteRatio)

                    VStack {
                        if whiteRatio < 0.52 {
                            Text(label)
                                .font(OvertureTypography.mono(9, weight: .bold))
                                .foregroundStyle(Color(hex: 0xECEAE2))
                                .padding(.top, 4)
                            Spacer()
                        } else {
                            Spacer()
                            Text(label)
                                .font(OvertureTypography.mono(9, weight: .bold))
                                .foregroundStyle(Color(hex: 0x181A1F))
                                .padding(.bottom, 4)
                        }
                    }
                }
            }
            .frame(width: 24)
            .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .strokeBorder(palette.hairline, lineWidth: 1)
            )
            .accessibilityLabel("Position evaluation \(label)")
        } else {
            HStack(spacing: 8) {
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Color(hex: 0x1D1F25)
                        Rectangle()
                            .fill(Color(hex: 0xECEAE2))
                            .frame(width: max(6, geo.size.width * whiteRatio))
                            .animation(.easeOut(duration: 0.3), value: whiteRatio)
                    }
                }
                .frame(height: 8)
                .clipShape(Capsule())
                .overlay(Capsule().strokeBorder(palette.hairline, lineWidth: 1))

                Text(label)
                    .font(OvertureTypography.mono(12, weight: .bold))
                    .foregroundStyle(palette.textPrimary)
                    .frame(minWidth: 44, alignment: .trailing)
            }
            .accessibilityLabel("Position evaluation \(label)")
        }
    }
}
