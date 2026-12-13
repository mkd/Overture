import SwiftUI

public struct HyperionBadgeView: View {
    public var version: String = "Hyperion"
    public var compact: Bool = false

    @Environment(\.overturePalette) private var palette
    @State private var sheetPresented = false

    public init(version: String = "Hyperion", compact: Bool = false) {
        self.version = version
        self.compact = compact
    }

    public var body: some View {
        Button {
            sheetPresented = true
        } label: {
            HStack(spacing: compact ? 4 : 5) {
                Image(systemName: "cpu")
                    .font(.system(size: compact ? 10.5 : 11, weight: .semibold))
                Text(compact ? version : "\(version) · by C. Camacho")
                    .font(.system(size: compact ? 11 : 11.5, weight: .medium))
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                Image(systemName: "info.circle")
                    .font(.system(size: compact ? 10.5 : 11))
            }
            .foregroundStyle(palette.accent)
            .padding(.horizontal, compact ? 8 : 10)
            .padding(.vertical, 5)
            .background(palette.accentSoft, in: Capsule())
            .overlay(
                Capsule()
                    .strokeBorder(palette.accent.opacity(0.32), lineWidth: 1)
            )
            .fixedSize(horizontal: true, vertical: false)
        }
        .buttonStyle(.plain)
        .sheet(isPresented: $sheetPresented) {
            HyperionInfoSheet(version: version)
                .presentationDetents([.medium])
                .presentationDragIndicator(.visible)
        }
    }
}

private struct HyperionInfoSheet: View {
    let version: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.overturePalette) private var palette

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 10) {
                    Label("Engine", systemImage: "cpu")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(palette.accent)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(palette.accentSoft, in: Capsule())

                    Text(version)
                        .font(OvertureTypography.display(26))
                        .foregroundStyle(palette.textPrimary)
                }

                Text("\(version) is a modern C++26 UCI chess engine developed by Claudio M. Camacho, powering Overture's server-side position evaluation and top candidate lines.")
                    .font(.body)
                    .foregroundStyle(palette.textSecondary)
                    .lineSpacing(4)

                VStack(alignment: .leading, spacing: 6) {
                    Text("Cloud Evaluation Pool")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text("Licensed under GPL-3.0-or-later and executed exclusively on Overture's backend engine pool so deep analysis stays fast without draining your device battery.")
                        .font(.footnote)
                        .foregroundStyle(palette.textSecondary)
                        .lineSpacing(3)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.secondary, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .strokeBorder(palette.hairline, lineWidth: 1)
                )

                Spacer()

                HStack(spacing: 12) {
                    Link(destination: URL(string: "https://github.com/mkd/hyperion")!) {
                        Label("View Hyperion on GitHub", systemImage: "arrow.up.right.square")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .foregroundStyle(palette.accentForeground)
                            .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }

                    Button {
                        dismiss()
                    } label: {
                        Text("Close")
                            .font(.subheadline.weight(.medium))
                            .padding(.horizontal, 18)
                            .padding(.vertical, 12)
                            .foregroundStyle(palette.textPrimary)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
            }
            .padding(24)
            .background(palette.elevated.ignoresSafeArea())
        }
    }
}
