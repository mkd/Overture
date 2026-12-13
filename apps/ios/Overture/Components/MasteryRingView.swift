import SwiftUI

public struct MasteryRingView: View {
    public let percent: Int
    public var size: CGFloat = 36
    public var lineWidth: CGFloat = 3

    @Environment(\.overturePalette) private var palette

    public init(percent: Int, size: CGFloat = 36, lineWidth: CGFloat = 3) {
        self.percent = min(100, max(0, percent))
        self.size = size
        self.lineWidth = lineWidth
    }

    public var body: some View {
        let progress = Double(percent) / 100.0
        ZStack {
            Circle()
                .stroke(palette.strongBorder, lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: progress)
                .stroke(
                    percent >= 90 ? palette.sage : palette.accent,
                    style: StrokeStyle(lineWidth: lineWidth, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
                .animation(.easeOut(duration: 0.45), value: progress)

            Text("\(percent)%")
                .font(OvertureTypography.mono(size * 0.27, weight: .semibold))
                .foregroundStyle(palette.textPrimary)
        }
        .frame(width: size, height: size)
        .accessibilityLabel("\(percent)% mastered")
    }
}
