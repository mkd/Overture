import SwiftUI
import OvertureCore

public struct RepertoiresView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.overturePalette) private var palette
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    @State private var addOpeningPresented = false
    @State private var newName = ""
    @State private var newSide: Side = .white
    @State private var newPgn = ""
    @State private var selectedStarterId: String = "ruy-lopez"
    @State private var creating = false

    @State private var pgnImportTarget: RepertoireSummary?
    @State private var pgnImportTitle = ""
    @State private var pgnImportText = ""
    @State private var importingPgn = false
    @State private var exportedPgnItem: (title: String, pgn: String)?

    public init() {}

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if appState.isSandboxMode {
                    guestBanner
                } else {
                    statsStrip
                    quickPracticeBar
                    repertoiresList
                }
            }
            .padding(.horizontal, horizontalSizeClass == .regular ? 20 : 14)
            .padding(.bottom, 28)
        }
        .background(palette.canvas)
        .refreshable {
            await appState.refreshWorkspace()
        }
        .sheet(isPresented: $addOpeningPresented) {
            addOpeningSheet
        }
        .sheet(item: $pgnImportTarget) { target in
            importPgnSheet(for: target)
        }
    }

    private var guestBanner: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Your Repertoires")
                .font(OvertureTypography.display(28))
                .foregroundStyle(palette.textPrimary)
            Text("Sign in to save unlimited White & Black opening trees, import PGN studies, and sync across Web, iPhone, and iPad.")
                .font(.subheadline)
                .foregroundStyle(palette.textSecondary)
            Button("Sign In or Create Account") {
                appState.exitGuestToSignIn()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(palette.accentForeground)
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .background(palette.accent, in: Capsule())
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
    }

    private var statsStrip: some View {
        let totals = appState.stats?.totals ?? RepertoireMetrics()
        let due = appState.totalDueMoves
        let streak = appState.stats?.dailyStreakDays ?? 0

        return LazyVGrid(
            columns: Array(
                repeating: GridItem(.flexible(), spacing: 10),
                count: horizontalSizeClass == .regular ? 4 : 2
            ),
            spacing: 10
        ) {
            statTile(title: "Moves Due", value: "\(due)", accent: due > 0)
            statTile(title: "Positions Mastered", value: "\(totals.positionsMastered) / \(totals.totalPlayerMoves)", accent: false)
            statTile(title: "Lines Memorized", value: "\(totals.linesMemorized) / \(totals.linesTotal)", accent: false)
            statTile(title: "Streak", value: "\(streak) day\(streak == 1 ? "" : "s")", accent: streak > 0)
        }
    }

    private func statTile(title: String, value: String, accent: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.caption)
                .foregroundStyle(palette.textSecondary)
            Text(value)
                .font(OvertureTypography.mono(20, weight: .bold))
                .foregroundStyle(accent ? palette.accent : palette.textPrimary)
        }
        .padding(13)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
    }

    private var quickPracticeBar: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Quick Practice")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(palette.textPrimary)
                Text("Review due openings cleanly")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
            }
            Spacer()
            ForEach(SessionDurationMinutes.allCases, id: \.self) { mins in
                Button {
                    appState.launchPractice(durationMinutes: mins)
                } label: {
                    Text(mins.label)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accentForeground)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 7)
                        .background(palette.accent, in: Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
    }

    private var repertoiresList: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Repertoires")
                    .font(OvertureTypography.display(26))
                    .foregroundStyle(palette.textPrimary)
                Spacer()
                Button {
                    let starter = StarterOpening.all.first!
                    selectedStarterId = starter.id
                    newName = starter.title.components(separatedBy: " — ").first ?? starter.title
                    newSide = starter.side
                    newPgn = starter.pgn
                    addOpeningPresented = true
                } label: {
                    Label("Add Opening", systemImage: "plus")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accentForeground)
                        .padding(.horizontal, 13)
                        .padding(.vertical, 8)
                        .background(palette.accent, in: Capsule())
                }
                .buttonStyle(.plain)
            }

            if appState.repertoires.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Start with a classic opening")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text("Overture organizes everything into one White tree and one Black tree. Pick an opening to jump straight onto the board.")
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)

                    ForEach(StarterOpening.all) { starter in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(starter.title)
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(palette.textPrimary)
                                Text(starter.subtitle)
                                    .font(OvertureTypography.mono(11))
                                    .foregroundStyle(palette.textSecondary)
                            }
                            Spacer()
                            Button("Add") {
                                Task { await addStarterAndOpen(starter) }
                            }
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(palette.accentSoft, in: Capsule())
                        }
                        .padding(10)
                        .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
                .padding(14)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
            } else {
                treeCard(for: .white, rep: appState.repertoireForSide(.white))
                treeCard(for: .black, rep: appState.repertoireForSide(.black))
            }
        }
    }

    private func treeCard(for side: Side, rep: RepertoireSummary?) -> some View {
        let title = side == .white ? "White Repertoire" : "Black Repertoire"
        let chapters = rep?.chapters ?? []

        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                if let rep {
                    MasteryRingView(percent: rep.metrics.masteryPercent, size: 42, lineWidth: 3.2)
                } else {
                    Circle()
                        .fill(side == .white ? Color(hex: 0xF4F3EF) : Color(hex: 0x1E2127))
                        .overlay(Circle().strokeBorder(palette.strongBorder, lineWidth: 1))
                        .frame(width: 42, height: 42)
                }

                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(side == .white ? Color(hex: 0xF4F3EF) : Color(hex: 0x1E2127))
                            .overlay(Circle().strokeBorder(palette.strongBorder, lineWidth: 1))
                            .frame(width: 10, height: 10)
                        Text(title)
                            .font(.headline)
                            .foregroundStyle(palette.textPrimary)
                    }

                    if let rep {
                        Text("\(rep.moveCount) moves · \(rep.metrics.movesDue) due · \(chapters.count) opening\(chapters.count == 1 ? "" : "s")")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    } else {
                        Text("No lines saved for \(side.label) yet")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    }
                }

                Spacer()

                if let rep {
                    Menu {
                        Button("Open Board", systemImage: "square.grid.2x2") {
                            appState.openInBuild(side: rep.side, repertoireId: rep.id)
                        }
                        Button("Practice Tree", systemImage: "play.fill") {
                            appState.launchPractice(repertoireId: rep.id)
                        }
                        Button("Import PGN", systemImage: "square.and.arrow.down") {
                            pgnImportTitle = ""
                            pgnImportText = ""
                            pgnImportTarget = rep
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                            .font(.title3)
                            .foregroundStyle(palette.textSecondary)
                    }
                }
            }

            if let rep {
                if !chapters.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Saved Openings")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)

                        ForEach(chapters) { ch in
                            HStack(spacing: 8) {
                                Button {
                                    appState.openInBuild(side: rep.side, repertoireId: rep.id, chapterId: ch.id)
                                } label: {
                                    HStack(spacing: 8) {
                                        Image(systemName: "bookmark.fill")
                                            .font(.caption2)
                                            .foregroundStyle(palette.accent)
                                        Text(ch.name)
                                            .font(.subheadline.weight(.medium))
                                            .foregroundStyle(palette.textPrimary)
                                            .lineLimit(1)
                                        Spacer()
                                        if ch.entryPly > 0 {
                                            Text("Move \( (ch.entryPly + 1) / 2 )")
                                                .font(OvertureTypography.mono(10.5))
                                                .foregroundStyle(palette.textSecondary)
                                        }
                                    }
                                }
                                .buttonStyle(.plain)

                                Button {
                                    appState.launchPractice(repertoireId: rep.id, chapterId: ch.id)
                                } label: {
                                    Image(systemName: "play.fill")
                                        .font(.caption2)
                                        .foregroundStyle(palette.accent)
                                        .frame(width: 26, height: 26)
                                        .background(palette.accentSoft, in: Circle())
                                }
                                .buttonStyle(.plain)

                                Button {
                                    Task { await deleteChapter(repertoireId: rep.id, chapterId: ch.id, name: ch.name) }
                                } label: {
                                    Image(systemName: "trash")
                                        .font(.caption2)
                                        .foregroundStyle(palette.textSecondary)
                                        .frame(width: 24, height: 26)
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                }

                HStack(spacing: 8) {
                    Button {
                        appState.openInBuild(side: rep.side, repertoireId: rep.id)
                    } label: {
                        Label("Explore", systemImage: "square.grid.2x2")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)

                    Button {
                        appState.launchPractice(repertoireId: rep.id)
                    } label: {
                        Label("Practice", systemImage: "play.fill")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentForeground)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(palette.accent, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                }
            } else {
                HStack(spacing: 8) {
                    Button {
                        appState.openInBuild(side: side)
                    } label: {
                        Label("Open Board", systemImage: "square.grid.2x2")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)

                    Button {
                        let starter = StarterOpening.all.first(where: { $0.side == side })
                        selectedStarterId = starter?.id ?? "empty"
                        newName = starter.map { $0.title.components(separatedBy: " — ").first ?? $0.title } ?? ""
                        newSide = side
                        newPgn = starter?.pgn ?? ""
                        addOpeningPresented = true
                    } label: {
                        Label("Add Opening", systemImage: "plus")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.accentForeground)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 9)
                            .background(palette.accent, in: RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(14)
        .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
    }

    private var addOpeningSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Starter Opening")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)

                        Menu {
                            Button("Custom Opening") {
                                selectedStarterId = "empty"
                                newPgn = ""
                                newName = ""
                            }
                            ForEach(StarterOpening.all) { s in
                                Button(s.title) {
                                    selectedStarterId = s.id
                                    newName = s.title.components(separatedBy: " — ").first ?? s.title
                                    newSide = s.side
                                    newPgn = s.pgn
                                }
                            }
                        } label: {
                            HStack {
                                Text(StarterOpening.all.first(where: { $0.id == selectedStarterId })?.title ?? "Custom Opening")
                                    .foregroundStyle(palette.textPrimary)
                                Spacer()
                                Image(systemName: "chevron.up.chevron.down")
                                    .foregroundStyle(palette.textSecondary)
                            }
                            .padding(12)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("Opening Name")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)
                        TextField("e.g. Sicilian Najdorf", text: $newName)
                            .padding(12)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                            .foregroundStyle(palette.textPrimary)
                    }

                    Picker("Side Tree", selection: $newSide) {
                        Text("White Repertoire").tag(Side.white)
                        Text("Black Repertoire").tag(Side.black)
                    }
                    .pickerStyle(.segmented)

                    VStack(alignment: .leading, spacing: 6) {
                        Text("Optional PGN")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)
                        TextEditor(text: $newPgn)
                            .font(OvertureTypography.mono(12))
                            .frame(minHeight: 120)
                            .scrollContentBackground(.hidden)
                            .padding(10)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                            .foregroundStyle(palette.textPrimary)
                    }

                    Button {
                        Task { await addOpeningAndExplore() }
                    } label: {
                        HStack {
                            if creating { ProgressView().tint(palette.accentForeground) }
                            Text(creating ? "Adding…" : "Add & Explore Board")
                                .font(.subheadline.weight(.semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 13)
                        .foregroundStyle(palette.accentForeground)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12))
                    }
                    .disabled(creating || newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(20)
            }
            .background(palette.elevated.ignoresSafeArea())
            .navigationTitle("Add Opening")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { addOpeningPresented = false }
                }
            }
        }
    }

    private func importPgnSheet(for rep: RepertoireSummary) -> some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                TextField("Opening name (e.g. Caro-Kann)", text: $pgnImportTitle)
                    .padding(12)
                    .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                    .foregroundStyle(palette.textPrimary)

                TextEditor(text: $pgnImportText)
                    .font(OvertureTypography.mono(12))
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12))
                    .foregroundStyle(palette.textPrimary)

                Button {
                    Task {
                        importingPgn = true
                        defer { importingPgn = false }
                        do {
                            let res = try await OvertureAPIClient.shared.importPgn(
                                repertoireId: rep.id,
                                pgn: pgnImportText,
                                chapterName: pgnImportTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : pgnImportTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                            )
                            pgnImportTarget = nil
                            await appState.refreshWorkspace()
                            appState.showToast("Imported \(res.importedMoves) moves (\(res.newMoves) new).", tone: .sage)
                            appState.openInBuild(side: rep.side, repertoireId: rep.id, chapterId: res.chapter?.id)
                        } catch {
                            appState.showToast(error.localizedDescription, tone: .crimson)
                        }
                    }
                } label: {
                    Text(importingPgn ? "Importing…" : "Import & Explore")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .foregroundStyle(palette.accentForeground)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12))
                }
                .disabled(importingPgn || pgnImportText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(20)
            .background(palette.elevated.ignoresSafeArea())
            .navigationTitle("Import PGN to \(rep.side.label)")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { pgnImportTarget = nil }
                }
            }
        }
    }

    private func addStarterAndOpen(_ starter: StarterOpening) async {
        do {
            let cleanTitle = starter.title.components(separatedBy: " — ").first ?? starter.title
            let added = try await appState.addOpeningToTree(
                side: starter.side,
                name: cleanTitle,
                pgn: starter.pgn
            )
            appState.showToast("Added \(cleanTitle).", tone: .sage)
            appState.openInBuild(side: starter.side, repertoireId: added.repertoireId, chapterId: added.chapterId)
        } catch let err as APIError where err.statusCode == 402 {
            appState.openSettings(tab: .subscription)
            appState.showToast(err.message, tone: .brass)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func addOpeningAndExplore() async {
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        creating = true
        defer { creating = false }

        do {
            let added = try await appState.addOpeningToTree(
                side: newSide,
                name: trimmed,
                pgn: newPgn
            )
            addOpeningPresented = false
            newName = ""
            newPgn = ""
            appState.showToast("Added \(trimmed).", tone: .sage)
            appState.openInBuild(side: newSide, repertoireId: added.repertoireId, chapterId: added.chapterId)
        } catch let err as APIError where err.statusCode == 402 {
            addOpeningPresented = false
            appState.openSettings(tab: .subscription)
            appState.showToast(err.message, tone: .brass)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func deleteChapter(repertoireId: String, chapterId: String, name: String) async {
        do {
            try await OvertureAPIClient.shared.deleteChapter(repertoireId: repertoireId, chapterId: chapterId)
            await appState.refreshWorkspace()
            appState.showToast("Removed \(name).", tone: .brass)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }
}
