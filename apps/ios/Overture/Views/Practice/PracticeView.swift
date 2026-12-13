import SwiftUI
import OvertureCore

public struct PracticeView: View {
    private enum SideFilter: String, CaseIterable {
        case all = "All"
        case white = "White"
        case black = "Black"
    }

    private struct DrillFeedbackState {
        enum Tone { case sage, brass, crimson }
        let tone: Tone
        let title: String
        let detail: String?
        let awaitContinue: Bool
    }

    @Environment(AppState.self) private var appState
    @Environment(\.overturePalette) private var palette
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    @State private var sideFilter: SideFilter = .all
    @State private var selectedRepId: String?
    @State private var selectedChapterId: String?
    @State private var expandedRepIds: Set<String> = []
    @State private var detailCache: [String: RepertoireDetailResponse] = [:]
    @State private var duration: SessionDurationMinutes = .ten
    @State private var includeNew = true

    @State private var loadingSession = false
    @State private var importingStarterId: String?

    // Active Drill Session
    @State private var sequences: [DrillSequence]?
    @State private var seqIndex = 0
    @State private var stepIndex = 0
    @State private var boardFen = START_CANONICAL_FEN
    @State private var lastMove: (from: String, to: String)?
    @State private var animatingSequence = false
    @State private var usedHint = false
    @State private var hintArrow: BoardOverlayArrow?
    @State private var lineCompleteSquare: String?
    @State private var lineCompleteBanner = false
    @State private var shakeSquare: String?
    @State private var feedback: DrillFeedbackState?

    @State private var secondsRemaining = 600
    @State private var stepStartTime = Date()
    @State private var drillTask: Task<Void, Never>?

    @State private var completedCount = 0
    @State private var cleanCount = 0
    @State private var mistakesCount = 0
    @State private var sessionFinished = false
    @State private var accuracyRingProgress: Double = 0

    public init() {}

    private var filteredRepertoires: [RepertoireSummary] {
        switch sideFilter {
        case .all: return appState.repertoires
        case .white: return appState.repertoires.filter { $0.side == .white }
        case .black: return appState.repertoires.filter { $0.side == .black }
        }
    }

    private var currentSequence: DrillSequence? {
        guard let sequences, seqIndex < sequences.count else { return nil }
        return sequences[seqIndex]
    }

    private var currentStep: DrillStep? {
        guard let seq = currentSequence, stepIndex < seq.steps.count else { return nil }
        return seq.steps[stepIndex]
    }

    private var previewInfo: (fen: String, orientation: Side, title: String) {
        let rep = filteredRepertoires.first { $0.id == selectedRepId }
            ?? filteredRepertoires.first
            ?? appState.repertoires.first
        guard let rep else {
            return (START_CANONICAL_FEN, .white, "Opening Preview")
        }
        if let chId = selectedChapterId,
           let ch = detailCache[rep.id]?.chapters.first(where: { $0.id == chId }) {
            return (ch.entryFen, rep.side, "\(rep.name) · \(ch.name)")
        }
        if let firstMove = detailCache[rep.id]?.moves.first {
            return (firstMove.toFen, rep.side, rep.name)
        }
        return (rep.startFen, rep.side, rep.name)
    }

    public var body: some View {
        Group {
            if appState.isSandboxMode {
                guestPracticeView
            } else if sessionFinished {
                sessionCompleteView
            } else if sequences != nil {
                activeDrillView
            } else {
                launcherView
            }
        }
        .background(palette.canvas)
        .onAppear {
            duration = appState.user?.sessionMinutes ?? .ten
            if selectedRepId == nil, let first = appState.repertoires.first?.id {
                selectedRepId = first
                expandedRepIds.insert(first)
                Task { await ensureDetailCached(first) }
            }
        }
        .onChange(of: appState.drillTriggerToken) { _, _ in
            if let target = appState.drillTarget {
                selectedRepId = target.repertoireId
                selectedChapterId = target.chapterId
                duration = target.durationMinutes ?? appState.user?.sessionMinutes ?? .ten
                Task { await startPracticeSession() }
            }
        }
        .onDisappear {
            drillTask?.cancel()
        }
    }

    private var guestPracticeView: some View {
        VStack(spacing: 16) {
            Spacer()
            ChessboardView(
                fen: START_CANONICAL_FEN,
                orientation: .white,
                pieceStyle: appState.pieceStyle,
                boardPreset: appState.boardPreset,
                interactive: false
            )
            .frame(maxWidth: 280)

            Text("Practice your openings")
                .font(OvertureTypography.display(26))
                .foregroundStyle(palette.textPrimary)

            Text("Sign in to build your repertoire and drill your saved lines with calm, fast daily sessions.")
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 340)

            Button("Sign In to Practice") {
                appState.exitGuestToSignIn()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(palette.accentForeground)
            .padding(.horizontal, 22)
            .padding(.vertical, 12)
            .background(palette.accent, in: Capsule())

            Spacer()
        }
        .padding(24)
    }

    // MARK: - Option B+ Practice Launcher

    private var launcherView: some View {
        ScrollView {
            VStack(spacing: 16) {
                // Top Due & Streak Summary Strip
                HStack {
                    HStack(spacing: 8) {
                        Text("\(appState.totalDueMoves)")
                            .font(OvertureTypography.mono(22, weight: .bold))
                            .foregroundStyle(appState.totalDueMoves > 0 ? palette.accent : palette.sage)
                        Text("moves due")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(palette.textSecondary)
                    }
                    Spacer()
                    if let streak = appState.stats?.dailyStreakDays {
                        Label("\(streak)d streak", systemImage: "flame.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(palette.accentSoft, in: Capsule())
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))

                if horizontalSizeClass == .regular {
                    HStack(alignment: .top, spacing: 18) {
                        launcherBoardAndControls
                            .frame(maxWidth: 460)
                        openingTreeSection
                    }
                } else {
                    launcherBoardAndControls
                    openingTreeSection
                }
            }
            .padding(.horizontal, horizontalSizeClass == .regular ? 20 : 14)
            .padding(.bottom, 28)
        }
    }

    private var launcherBoardAndControls: some View {
        let preview = previewInfo
        return VStack(spacing: 12) {
            VStack(spacing: 10) {
                HStack {
                    Text(preview.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                        .lineLimit(1)
                    Spacer()
                    Text(preview.orientation.label)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(palette.textSecondary)
                }

                ChessboardView(
                    fen: preview.fen,
                    orientation: preview.orientation,
                    pieceStyle: appState.pieceStyle,
                    boardPreset: appState.boardPreset,
                    interactive: false
                )
                .frame(maxWidth: 340)
            }
            .padding(14)
            .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))

            // Session Config Card
            VStack(spacing: 12) {
                HStack(spacing: 8) {
                    ForEach(SessionDurationMinutes.allCases, id: \.self) { mins in
                        let selected = duration == mins
                        Button {
                            duration = mins
                        } label: {
                            Text(mins.label)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(selected ? palette.accentForeground : palette.textPrimary)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 9)
                                .background(selected ? palette.accent : palette.secondary, in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }

                Toggle("Include new moves", isOn: $includeNew)
                    .font(.subheadline)
                    .tint(palette.accent)
                    .foregroundStyle(palette.textPrimary)

                Button {
                    Task { await startPracticeSession() }
                } label: {
                    HStack(spacing: 8) {
                        if loadingSession {
                            ProgressView().scaleEffect(0.8).tint(palette.accentForeground)
                        } else {
                            Image(systemName: "play.fill")
                        }
                        Text(loadingSession ? "Preparing drills…" : "Start Practice")
                            .font(.subheadline.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 13)
                    .foregroundStyle(palette.accentForeground)
                    .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .disabled(loadingSession || appState.repertoires.isEmpty)
            }
            .padding(14)
            .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
        }
    }

    private var openingTreeSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Opening Tree")
                    .font(OvertureTypography.display(22))
                    .foregroundStyle(palette.textPrimary)
                Spacer()
                Picker("Filter", selection: $sideFilter) {
                    ForEach(SideFilter.allCases, id: \.self) { f in
                        Text(f.rawValue).tag(f)
                    }
                }
                .pickerStyle(.segmented)
                .frame(width: 190)
            }

            if filteredRepertoires.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Quick-add a classic opening to start practicing immediately:")
                        .font(.subheadline)
                        .foregroundStyle(palette.textSecondary)

                    ForEach(StarterOpening.all.prefix(3)) { starter in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(starter.title)
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(palette.textPrimary)
                                Text(starter.subtitle)
                                    .font(OvertureTypography.mono(11.5))
                                    .foregroundStyle(palette.textSecondary)
                            }
                            Spacer()
                            Button {
                                Task { await addStarterAndSelect(starter) }
                            } label: {
                                if importingStarterId == starter.id {
                                    ProgressView().scaleEffect(0.75)
                                } else {
                                    Text("Add")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(palette.accentForeground)
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 6)
                                        .background(palette.accent, in: Capsule())
                                }
                            }
                            .buttonStyle(.plain)
                            .disabled(importingStarterId != nil)
                        }
                        .padding(12)
                        .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                }
                .padding(14)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
            } else {
                // Option: All Openings selector
                Button {
                    selectedRepId = nil
                    selectedChapterId = nil
                } label: {
                    HStack {
                        Text("All Openings")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                        Spacer()
                        Text("\(appState.totalDueMoves) due")
                            .font(OvertureTypography.mono(12, weight: .semibold))
                            .foregroundStyle(palette.accent)
                    }
                    .padding(12)
                    .background(selectedRepId == nil ? palette.accentSoft : palette.elevated, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(selectedRepId == nil ? palette.accent : palette.hairline, lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)

                ForEach(filteredRepertoires) { rep in
                    let isSelected = selectedRepId == rep.id && selectedChapterId == nil
                    let isExpanded = expandedRepIds.contains(rep.id)
                    let chapters = detailCache[rep.id]?.chapters ?? []

                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 12) {
                            Button {
                                selectedRepId = rep.id
                                selectedChapterId = nil
                                if expandedRepIds.contains(rep.id) {
                                    expandedRepIds.remove(rep.id)
                                } else {
                                    expandedRepIds.insert(rep.id)
                                    Task { await ensureDetailCached(rep.id) }
                                }
                            } label: {
                                HStack(spacing: 10) {
                                    MasteryRingView(percent: rep.metrics.masteryPercent, size: 36, lineWidth: 3)

                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(rep.name)
                                            .font(.subheadline.weight(.semibold))
                                            .foregroundStyle(palette.textPrimary)
                                        Text("\(rep.side.label) · \(rep.metrics.movesDue) due · \(rep.metrics.linesMemorized)/\(rep.metrics.linesTotal) lines")
                                            .font(.caption)
                                            .foregroundStyle(palette.textSecondary)
                                    }

                                    Spacer()

                                    Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(palette.textSecondary)
                                }
                            }
                            .buttonStyle(.plain)
                        }

                        if isExpanded && !chapters.isEmpty {
                            VStack(spacing: 6) {
                                ForEach(chapters) { ch in
                                    let chSelected = selectedRepId == rep.id && selectedChapterId == ch.id
                                    Button {
                                        selectedRepId = rep.id
                                        selectedChapterId = ch.id
                                    } label: {
                                        HStack {
                                            Image(systemName: "bookmark.fill")
                                                .font(.caption2)
                                                .foregroundStyle(palette.accent)
                                            Text(ch.name)
                                                .font(.caption.weight(.medium))
                                                .foregroundStyle(palette.textPrimary)
                                            Spacer()
                                            Text("ply \(ch.entryPly)")
                                                .font(OvertureTypography.mono(10.5))
                                                .foregroundStyle(palette.textSecondary)
                                        }
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 8)
                                        .background(chSelected ? palette.accentSoft : palette.secondary, in: RoundedRectangle(cornerRadius: 8))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(.leading, 12)
                        }
                    }
                    .padding(12)
                    .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .strokeBorder(isSelected ? palette.accent : palette.hairline, lineWidth: isSelected ? 1.5 : 1)
                    )
                }
            }
        }
    }

    // MARK: - Active Drill View

    @ViewBuilder
    private var activeDrillView: some View {
        if let seq = currentSequence {
            let mins = secondsRemaining / 60
            let secs = secondsRemaining % 60
            let totalInSession = (sequences ?? []).reduce(0) { $0 + $1.steps.count }
            let completedSoFar = (sequences ?? []).prefix(seqIndex).reduce(0) { $0 + $1.steps.count } + stepIndex

            VStack(spacing: 12) {
            // Top Drill Status Pill
            HStack {
                Text("Move \(min(totalInSession, completedSoFar + 1)) of \(max(1, totalInSession))")
                    .font(OvertureTypography.mono(12.5, weight: .semibold))
                    .foregroundStyle(palette.textPrimary)

                Spacer()

                Text(String(format: "%02d:%02d", mins, secs))
                    .font(OvertureTypography.mono(13, weight: .bold))
                    .foregroundStyle(palette.accent)

                Button("End") {
                    finishSession()
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.textSecondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(palette.secondary, in: Capsule())
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .overtureGlass(in: Capsule())
            .padding(.horizontal, 14)

            ZStack {
                ChessboardView(
                    fen: boardFen,
                    orientation: seq.side,
                    pieceStyle: appState.pieceStyle,
                    boardPreset: appState.boardPreset,
                    interactive: !animatingSequence && feedback?.awaitContinue != true,
                    lastMove: lastMove,
                    arrows: hintArrow.map { [$0] } ?? [],
                    lineCompleteSquare: lineCompleteSquare,
                    shakeSquare: shakeSquare,
                    onMove: { from, to, promo in
                        Task { await handlePlayerAttempt(from: from, to: to, promotion: promo) }
                    }
                )
                .frame(maxWidth: horizontalSizeClass == .regular ? 500 : 420)
                .padding(.horizontal, 14)

                if lineCompleteBanner {
                    VStack {
                        HStack(spacing: 8) {
                            Image(systemName: "checkmark.seal.fill")
                                .foregroundStyle(palette.sage)
                            Text("Line Complete")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.textPrimary)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 9)
                        .overtureGlass(in: Capsule())
                        .shadow(color: .black.opacity(0.25), radius: 10, y: 4)
                        Spacer()
                    }
                    .padding(.top, 12)
                    .transition(.move(edge: .top).combined(with: .opacity))
                }
            }

            // Prompt / Feedback Banner
            VStack(spacing: 10) {
                if let feedback {
                    HStack(spacing: 10) {
                        Circle()
                            .fill(feedbackColor(feedback.tone))
                            .frame(width: 9, height: 9)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(feedback.title)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(palette.textPrimary)
                            if let detail = feedback.detail {
                                Text(detail)
                                    .font(.caption)
                                    .foregroundStyle(palette.textSecondary)
                            }
                        }
                        Spacer()
                        if feedback.awaitContinue {
                            Button("Continue") {
                                advanceStep()
                            }
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentForeground)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(palette.accent, in: Capsule())
                        }
                    }
                } else {
                    HStack {
                        Text(animatingSequence ? "Playing line context…" : "Your move (\(seq.side.label))")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(palette.textPrimary)
                        Spacer()
                        Button {
                            revealHint()
                        } label: {
                            Label("Hint", systemImage: "lightbulb")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.accent)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(palette.accentSoft, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(animatingSequence)
                    }
                }
            }
            .padding(14)
            .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
            .padding(.horizontal, 14)
            .frame(maxWidth: 520)

                Spacer()
            }
            .padding(.top, 6)
        } else {
            launcherView
        }
    }

    private func feedbackColor(_ tone: DrillFeedbackState.Tone) -> Color {
        switch tone {
        case .sage: return palette.sage
        case .brass: return palette.accent
        case .crimson: return palette.crimson
        }
    }

    // MARK: - Session Complete Celebration View

    private var sessionCompleteView: some View {
        let total = max(1, completedCount)
        let accuracy = Int((Double(cleanCount) / Double(total) * 100.0).rounded())

        return VStack(spacing: 22) {
            Spacer()

            VStack(spacing: 18) {
                ZStack {
                    Circle()
                        .stroke(palette.strongBorder, lineWidth: 8)
                    Circle()
                        .trim(from: 0, to: accuracyRingProgress)
                        .stroke(
                            accuracy >= 80 ? palette.sage : palette.accent,
                            style: StrokeStyle(lineWidth: 8, lineCap: .round)
                        )
                        .rotationEffect(.degrees(-90))
                        .animation(.easeOut(duration: 0.75), value: accuracyRingProgress)

                    VStack(spacing: 2) {
                        Text("\(accuracy)%")
                            .font(OvertureTypography.mono(28, weight: .bold))
                            .foregroundStyle(palette.textPrimary)
                        Text("Accuracy")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    }
                }
                .frame(width: 118, height: 118)
                .onAppear {
                    accuracyRingProgress = Double(accuracy) / 100.0
                }

                Text("Practice Complete")
                    .font(OvertureTypography.display(30))
                    .foregroundStyle(palette.textPrimary)

                Text(accuracy >= 90 ? "Sharp recall — your review schedule is updated." : "Good work — tricky positions will come back sooner.")
                    .font(.subheadline)
                    .foregroundStyle(palette.textSecondary)
                    .multilineTextAlignment(.center)

                HStack(spacing: 12) {
                    statPill(title: "Reviewed", value: "\(completedCount)")
                    statPill(title: "Clean", value: "\(cleanCount)")
                    statPill(title: "Missed", value: "\(mistakesCount)")
                }

                HStack(spacing: 12) {
                    Button {
                        sessionFinished = false
                        Task { await startPracticeSession() }
                    } label: {
                        Label("Practice Again", systemImage: "arrow.counterclockwise")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .foregroundStyle(palette.accentForeground)
                            .background(palette.accent, in: RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)

                    Button {
                        sessionFinished = false
                        sequences = nil
                        appState.activeTab = .build
                    } label: {
                        Text("Back to Board")
                            .font(.subheadline.weight(.semibold))
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .foregroundStyle(palette.textPrimary)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(24)
            .background(palette.elevated, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
            .frame(maxWidth: 440)
            .padding(.horizontal, 20)

            Spacer()
        }
    }

    private func statPill(title: String, value: String) -> some View {
        VStack(spacing: 3) {
            Text(value)
                .font(OvertureTypography.mono(18, weight: .bold))
                .foregroundStyle(palette.textPrimary)
            Text(title)
                .font(.caption)
                .foregroundStyle(palette.textSecondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 10)
        .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
    }

    // MARK: - Practice Engine & Sync

    private func ensureDetailCached(_ repId: String) async {
        if detailCache[repId] != nil { return }
        if let fetched = try? await OvertureAPIClient.shared.getRepertoire(id: repId) {
            detailCache[repId] = fetched
            appState.offlineStore.upsertRepertoireDetail(fetched)
        } else if let local = appState.offlineStore.loadRepertoireDetail(id: repId) {
            detailCache[repId] = local
        }
    }

    private func addStarterAndSelect(_ starter: StarterOpening) async {
        importingStarterId = starter.id
        defer { importingStarterId = nil }
        do {
            let cleanTitle = starter.title.components(separatedBy: " — ").first ?? starter.title
            let created = try await OvertureAPIClient.shared.createRepertoire(name: cleanTitle, side: starter.side)
            _ = try await OvertureAPIClient.shared.importPgn(repertoireId: created.repertoire.id, pgn: starter.pgn, chapterName: cleanTitle)
            await appState.refreshWorkspace()
            selectedRepId = created.repertoire.id
            expandedRepIds.insert(created.repertoire.id)
            await ensureDetailCached(created.repertoire.id)
            appState.showToast("Added \(cleanTitle).", tone: .sage)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func startPracticeSession() async {
        loadingSession = true
        defer { loadingSession = false }

        let session: DrillSessionResponse
        do {
            session = try await OvertureAPIClient.shared.createDrillSession(
                repertoireId: selectedRepId,
                chapterId: selectedChapterId,
                durationMinutes: duration,
                includeNew: includeNew
            )
        } catch {
            // Offline fallback using SwiftData + OvertureCore
            session = appState.offlineStore.buildOfflineDrillSession(
                repertoireId: selectedRepId,
                chapterId: selectedChapterId,
                durationMinutes: duration,
                includeNew: includeNew
            )
            if !session.sequences.isEmpty {
                appState.showToast("Practicing offline — reviews will sync later.", tone: .brass)
            }
        }

        guard !session.sequences.isEmpty else {
            appState.showToast("Nothing due right now in the selected opening.", tone: .sage)
            return
        }

        completedCount = 0
        cleanCount = 0
        mistakesCount = 0
        sessionFinished = false
        accuracyRingProgress = 0
        sequences = session.sequences
        seqIndex = 0
        stepIndex = 0
        secondsRemaining = duration.rawValue * 60
        beginCurrentSequence()
        startClockTask()
    }

    private func startClockTask() {
        drillTask?.cancel()
        drillTask = Task {
            while !Task.isCancelled && sequences != nil && !sessionFinished {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { break }
                if secondsRemaining > 0 {
                    secondsRemaining -= 1
                }
            }
        }
    }

    private func beginCurrentSequence() {
        guard let seq = currentSequence else {
            finishSession()
            return
        }
        feedback = nil
        usedHint = false
        hintArrow = nil
        lineCompleteBanner = false
        lineCompleteSquare = nil
        shakeSquare = nil
        boardFen = seq.startFen
        lastMove = nil

        if seq.leadInMoves.isEmpty {
            animatingSequence = false
            stepStartTime = Date()
            return
        }

        animatingSequence = true
        Task {
            try? await Task.sleep(for: .milliseconds(220))
            for move in seq.leadInMoves {
                guard !Task.isCancelled, sequences != nil else { return }
                boardFen = move.toFen
                lastMove = (String(move.uci.prefix(2)), String(move.uci.dropFirst(2).prefix(2)))
                FeedbackEngine.shared.playMove()
                try? await Task.sleep(for: .milliseconds(280))
            }
            animatingSequence = false
            stepStartTime = Date()
        }
    }

    private func handlePlayerAttempt(from: Square, to: Square, promotion: PieceType?) async {
        guard let seq = currentSequence,
              let step = currentStep,
              let pos = ChessPosition(fen: boardFen),
              let played = pos.apply(from: from, to: to, promotion: promotion) else {
            return
        }

        let outcome = evaluateDrillAttempt(step: step, playedUci: played.info.uci)
        switch outcome {
        case .correct:
            let elapsedMs = max(150, Int(Date().timeIntervalSince(stepStartTime) * 1000))
            let wasClean = !usedHint
            let isCapture = pos[to] != nil
            boardFen = played.info.toFen
            lastMove = (from.algebraic, to.algebraic)
            hintArrow = nil
            shakeSquare = nil
            FeedbackEngine.shared.playMove(isCapture: isCapture, isCheck: played.position.isInCheck)

            completedCount += 1
            if wasClean { cleanCount += 1 }
            await submitReviewRecord(step: step, correct: true, usedHint: usedHint, elapsedMs: elapsedMs, chainLength: seq.steps.count)

            // Check if last step in chain
            if stepIndex + 1 >= seq.steps.count {
                lineCompleteSquare = to.algebraic
                withAnimation(.spring(response: 0.35, dampingFraction: 0.78)) {
                    lineCompleteBanner = true
                }
                FeedbackEngine.shared.playLineComplete()
                try? await Task.sleep(for: .milliseconds(620))
                lineCompleteBanner = false
                lineCompleteSquare = nil
                advanceStep()
            } else {
                advanceStep()
            }

        case .alternate:
            // Friendly brass cue + undo without penalty
            FeedbackEngine.shared.playAlternateCue()
            feedback = DrillFeedbackState(
                tone: .brass,
                title: "Also in your repertoire",
                detail: "Try your other saved move from this position.",
                awaitContinue: false
            )

        case .wrong:
            usedHint = true
            mistakesCount += 1
            shakeSquare = to.algebraic
            FeedbackEngine.shared.playError()
            let elapsedMs = max(150, Int(Date().timeIntervalSince(stepStartTime) * 1000))
            await submitReviewRecord(step: step, correct: false, usedHint: true, elapsedMs: elapsedMs, chainLength: seq.steps.count)

            let fromHint = String(step.targetUci.prefix(2))
            let toHint = String(step.targetUci.dropFirst(2).prefix(2))
            hintArrow = BoardOverlayArrow(from: fromHint, to: toHint, style: .brass)
            feedback = DrillFeedbackState(
                tone: .crimson,
                title: "Expected \(step.targetSan)",
                detail: "Scheduled for an earlier review.",
                awaitContinue: true
            )
        }
    }

    private func revealHint() {
        guard let step = currentStep else { return }
        usedHint = true
        let fromHint = String(step.targetUci.prefix(2))
        let toHint = String(step.targetUci.dropFirst(2).prefix(2))
        hintArrow = BoardOverlayArrow(from: fromHint, to: toHint, style: .brass)
        feedback = DrillFeedbackState(
            tone: .brass,
            title: "Hint shown",
            detail: "Follow the highlighted square to play \(step.targetSan).",
            awaitContinue: false
        )
    }

    private func advanceStep() {
        guard let sequences, let seq = currentSequence else {
            finishSession()
            return
        }
        feedback = nil
        hintArrow = nil
        shakeSquare = nil
        usedHint = false

        if stepIndex + 1 < seq.steps.count {
            let nextStepIdx = stepIndex + 1
            stepIndex = nextStepIdx
            let nextStep = seq.steps[nextStepIdx]
            if let reply = nextStep.opponentReplyBefore {
                animatingSequence = true
                Task {
                    try? await Task.sleep(for: .milliseconds(220))
                    boardFen = reply.toFen
                    lastMove = (String(reply.uci.prefix(2)), String(reply.uci.dropFirst(2).prefix(2)))
                    FeedbackEngine.shared.playMove()
                    try? await Task.sleep(for: .milliseconds(180))
                    animatingSequence = false
                    stepStartTime = Date()
                }
            } else {
                stepStartTime = Date()
            }
            return
        }

        if seqIndex + 1 < sequences.count {
            seqIndex += 1
            stepIndex = 0
            beginCurrentSequence()
        } else {
            finishSession()
        }
    }

    private func submitReviewRecord(
        step: DrillStep,
        correct: Bool,
        usedHint: Bool,
        elapsedMs: Int,
        chainLength: Int
    ) async {
        do {
            let res = try await OvertureAPIClient.shared.submitDrillReview(
                cardId: step.cardId,
                correct: correct,
                usedHint: usedHint,
                elapsedMs: elapsedMs,
                chainLength: chainLength
            )
            appState.offlineStore.applyServerReviewCard(res.card)
        } catch {
            _ = appState.offlineStore.recordLocalOfflineReview(
                cardId: step.cardId,
                correct: correct,
                usedHint: usedHint,
                elapsedMs: elapsedMs,
                chainLength: chainLength
            )
        }
    }

    private func finishSession() {
        drillTask?.cancel()
        if completedCount > 0 {
            FeedbackEngine.shared.playSessionComplete()
            sessionFinished = true
            sequences = nil
            Task { await appState.refreshWorkspace() }
        } else {
            sequences = nil
            sessionFinished = false
        }
    }
}
