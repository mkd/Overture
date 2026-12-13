import SwiftUI
import OvertureCore

public struct HyperionSectionView: View {
    public let currentFen: String
    public let entitlement: EffectiveEntitlement?
    public let engineVersion: String
    public let analysis: HyperionAnalysisResponse?
    public let analyzing: Bool
    public let streamingDepth: Int?
    public let targetDepth: Int?
    public let showArrow: Bool
    public let isSandbox: Bool
    public let existingMovesFromCurrent: Set<String>

    public let onToggleArrow: (Bool) -> Void
    public let onAnalyzeDepth: (Int) -> Void
    public let onStop: () -> Void
    public let onPlayUci: (String) -> Void
    public let onSaveUci: (String) -> Void
    public let onOpenSubscription: () -> Void
    public let onRequestSignIn: () -> Void

    @Environment(\.overturePalette) private var palette

    private static let proDepthSteps = [22, 26, 30, 35, 40]
    private static let ultraDepthSteps = [44, 48]

    private struct NextDepthStep {
        let targetDepth: Int
        let tier: String // free | pro | ultra
        let requiresUpgrade: Bool
        let costsCredit: Bool

        var buttonLabel: String {
            if tier == "pro" && requiresUpgrade { return "Deeper (d\(targetDepth)) · Pro" }
            if tier == "ultra" && requiresUpgrade { return "Depth \(targetDepth) · Credits" }
            if costsCredit { return "Depth \(targetDepth) · 1 credit" }
            return "Go deeper · d\(targetDepth)"
        }
    }

    private var nextStep: NextDepthStep? {
        guard let analysis else { return nil }
        let basis = (analysis.cappedByTime == true)
            ? max(analysis.depth, analysis.requestedDepth ?? analysis.depth)
            : analysis.depth

        if entitlement?.isPro != true {
            if basis < 20 {
                return NextDepthStep(targetDepth: 20, tier: "free", requiresUpgrade: false, costsCredit: false)
            }
            if let nextPro = Self.proDepthSteps.first(where: { $0 > basis }) {
                let hasCredit = (entitlement?.creditsBalance ?? 0) >= 1
                return NextDepthStep(targetDepth: nextPro, tier: "pro", requiresUpgrade: !hasCredit, costsCredit: hasCredit)
            }
            return nil
        }

        if let nextPro = Self.proDepthSteps.first(where: { $0 > basis }) {
            return NextDepthStep(targetDepth: nextPro, tier: "pro", requiresUpgrade: false, costsCredit: false)
        }

        if let nextUltra = Self.ultraDepthSteps.first(where: { $0 > basis }) {
            let needsCredit = entitlement?.isLifetime != true
            return NextDepthStep(
                targetDepth: nextUltra,
                tier: "ultra",
                requiresUpgrade: needsCredit && (entitlement?.creditsBalance ?? 0) < 1,
                costsCredit: needsCredit
            )
        }
        return nil
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                HyperionBadgeView(version: analysis?.engineVersion ?? engineVersion)
                Spacer()
                Toggle(isOn: Binding(get: { showArrow }, set: { onToggleArrow($0) })) {
                    Text("Arrow")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.textSecondary)
                }
                .toggleStyle(.switch)
                .labelsHidden()
                Text("Arrow")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(palette.textSecondary)
            }

            if isSandbox {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Sign in to evaluate positions with Hyperion and explore candidate lines up to depth 40+.")
                        .font(.subheadline)
                        .foregroundStyle(palette.textSecondary)
                    Button("Sign In to Analyze") {
                        onRequestSignIn()
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.accentForeground)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 9)
                    .background(palette.accent, in: Capsule())
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            } else {
                // Depth & Action Controls
                HStack(spacing: 8) {
                    if analyzing {
                        HStack(spacing: 8) {
                            ProgressView()
                                .scaleEffect(0.8)
                                .tint(palette.accent)
                            Text("Depth \(streamingDepth ?? 0)\(targetDepth.map { " / \($0)" } ?? "")")
                                .font(OvertureTypography.mono(13, weight: .semibold))
                                .foregroundStyle(palette.textPrimary)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(palette.secondary, in: Capsule())

                        Button {
                            onStop()
                        } label: {
                            Label("Stop", systemImage: "stop.fill")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.crimson)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(palette.crimsonSoft, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    } else {
                        Button {
                            let initial = entitlement?.isPro == true ? 22 : 20
                            onAnalyzeDepth(initial)
                        } label: {
                            Label(
                                analysis == nil ? "Analyze" : "Re-run d\(entitlement?.isPro == true ? 22 : 20)",
                                systemImage: "cpu"
                            )
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentForeground)
                            .padding(.horizontal, 13)
                            .padding(.vertical, 8)
                            .background(palette.accent, in: Capsule())
                        }
                        .buttonStyle(.plain)

                        if let step = nextStep {
                            Button {
                                if step.requiresUpgrade {
                                    onOpenSubscription()
                                } else {
                                    onAnalyzeDepth(step.targetDepth)
                                }
                            } label: {
                                Text(step.buttonLabel)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(step.requiresUpgrade ? palette.accent : palette.textPrimary)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 8)
                                    .background(
                                        step.requiresUpgrade ? palette.accentSoft : palette.secondary,
                                        in: Capsule()
                                    )
                                    .overlay(
                                        Capsule()
                                            .strokeBorder(step.requiresUpgrade ? palette.accent.opacity(0.4) : palette.hairline, lineWidth: 1)
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    Spacer()

                    if let analysis {
                        HStack(spacing: 6) {
                            Text("Depth \(analysis.depth)")
                                .font(OvertureTypography.mono(11, weight: .semibold))
                                .foregroundStyle(palette.accent)
                            if analysis.cached {
                                Text("Cached")
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.sage)
                            }
                        }
                    }
                }

                // Quota / Credits hint
                if let ent = entitlement {
                    if !ent.isPro, let rem = ent.quickAnalysesRemainingToday {
                        Text("\(rem) quick checks left today (Depth 20)")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    } else if ent.isPro && !ent.isLifetime {
                        Text(ent.creditsBalance > 0
                             ? "Pro up to depth 40 · \(ent.creditsBalance) ultra-deep credits available"
                             : "Pro included up to depth 40")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    }
                }

                // WDL Bar
                if let wdl = analysis?.wdlWhite {
                    VStack(alignment: .leading, spacing: 5) {
                        HStack {
                            Text("Win \(String(format: "%.0f%%", wdl.winPct))")
                            Spacer()
                            Text("Draw \(String(format: "%.0f%%", wdl.drawPct))")
                            Spacer()
                            Text("Loss \(String(format: "%.0f%%", wdl.lossPct))")
                        }
                        .font(OvertureTypography.mono(11, weight: .medium))
                        .foregroundStyle(palette.textSecondary)

                        GeometryReader { geo in
                            HStack(spacing: 1) {
                                Rectangle()
                                    .fill(Color(hex: 0xECEAE2))
                                    .frame(width: max(2, geo.size.width * wdl.winPct / 100.0))
                                Rectangle()
                                    .fill(Color(hex: 0x6B6F78))
                                    .frame(width: max(2, geo.size.width * wdl.drawPct / 100.0))
                                Rectangle()
                                    .fill(Color(hex: 0x22262E))
                            }
                        }
                        .frame(height: 6)
                        .clipShape(Capsule())
                    }
                }

                // Candidate Lines
                if let lines = analysis?.lines, !lines.isEmpty {
                    VStack(spacing: 8) {
                        ForEach(lines) { line in
                            let firstUci = line.pvUci.first ?? ""
                            let alreadySaved = !firstUci.isEmpty && existingMovesFromCurrent.contains(firstUci.lowercased())
                            let pvPreview = line.pvSan.prefix(7).joined(separator: " ")

                            HStack(spacing: 10) {
                                Button {
                                    if !firstUci.isEmpty {
                                        onPlayUci(firstUci)
                                    }
                                } label: {
                                    HStack(spacing: 10) {
                                        Text(formatEvalScore(cp: line.scoreWhiteCp, mate: line.scoreWhiteMate))
                                            .font(OvertureTypography.mono(12, weight: .bold))
                                            .foregroundStyle(palette.accent)
                                            .frame(width: 48, alignment: .leading)

                                        Text(pvPreview.isEmpty ? firstUci : pvPreview)
                                            .font(OvertureTypography.mono(12.5, weight: .medium))
                                            .foregroundStyle(palette.textPrimary)
                                            .lineLimit(1)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .buttonStyle(.plain)

                                if !firstUci.isEmpty {
                                    Button {
                                        onSaveUci(firstUci)
                                    } label: {
                                        Image(systemName: alreadySaved ? "checkmark" : "plus")
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(alreadySaved ? palette.sage : palette.textPrimary)
                                            .frame(width: 28, height: 28)
                                            .background(
                                                alreadySaved ? palette.sageSoft : palette.canvas,
                                                in: Circle()
                                            )
                                    }
                                    .buttonStyle(.plain)
                                    .disabled(alreadySaved)
                                }
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 11, style: .continuous)
                                    .strokeBorder(palette.hairline, lineWidth: 1)
                            )
                        }
                    }
                } else if !analyzing {
                    Text("Tap Analyze to see Hyperion's top lines and evaluation.")
                        .font(.footnote)
                        .foregroundStyle(palette.textSecondary)
                }
            }
        }
    }
}
