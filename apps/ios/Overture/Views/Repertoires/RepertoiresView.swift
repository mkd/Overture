import SwiftUI
import OvertureCore

public struct RepertoiresView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.overturePalette) private var palette
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    @State private var newModalPresented = false
    @State private var newName = ""
    @State private var newSide: Side = .white
    @State private var newPgn = ""
    @State private var selectedStarterId: String = "empty"
    @State private var creating = false

    @State private var renameTarget: RepertoireSummary?
    @State private var renameDraft = ""
    @State private var deleteTarget: RepertoireSummary?
    @State private var exportedPgn: (title: String, pgn: String)?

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
        .sheet(isPresented: $newModalPresented) {
            newRepertoireSheet
        }
        .alert(
            "Rename Repertoire",
            isPresented: Binding(
                get: { renameTarget != nil },
                set: { if !$0 { renameTarget = nil } }
            )
        ) {
            TextField("Repertoire name", text: $renameDraft)
            Button("Save") {
                if let target = renameTarget {
                    Task { await commitRename(target) }
                }
            }
            Button("Cancel", role: .cancel) { renameTarget = nil }
        }
        .confirmationDialog(
            "Delete \"\(deleteTarget?.name ?? "")\"?",
            isPresented: Binding(
                get: { deleteTarget != nil },
                set: { if !$0 { deleteTarget = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete Repertoire", role: .destructive) {
                if let target = deleteTarget {
                    Task { await commitDelete(target) }
                }
            }
            Button("Cancel", role: .cancel) { deleteTarget = nil }
        } message: {
            Text("All moves, bookmarks, and review history inside this repertoire will be permanently deleted.")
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
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Repertoires")
                    .font(OvertureTypography.display(26))
                    .foregroundStyle(palette.textPrimary)
                Spacer()
                Button {
                    newModalPresented = true
                } label: {
                    Label("New", systemImage: "plus")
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
                    Text("No saved repertoires yet")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text("Start from a starter opening below or switch to Build to add moves straight from the board.")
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
                                Task { await addStarter(starter) }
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
                ForEach(appState.repertoires) { rep in
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 12) {
                            MasteryRingView(percent: rep.metrics.masteryPercent, size: 42, lineWidth: 3.2)

                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 6) {
                                    Circle()
                                        .fill(rep.side == .white ? Color(hex: 0xF4F3EF) : Color(hex: 0x1E2127))
                                        .overlay(Circle().strokeBorder(palette.strongBorder, lineWidth: 1))
                                        .frame(width: 10, height: 10)
                                    Text(rep.name)
                                        .font(.headline)
                                        .foregroundStyle(palette.textPrimary)
                                        .lineLimit(1)
                                }

                                Text("\(rep.moveCount) moves · \(rep.metrics.movesDue) due · \(rep.metrics.linesMemorized)/\(rep.metrics.linesTotal) lines")
                                    .font(.caption)
                                    .foregroundStyle(palette.textSecondary)
                            }

                            Spacer()

                            Menu {
                                Button("Open in Build", systemImage: "square.grid.2x2") {
                                    appState.activeRepertoireId = rep.id
                                    appState.activeTab = .build
                                }
                                Button("Practice Now", systemImage: "play.fill") {
                                    appState.launchPractice(repertoireId: rep.id)
                                }
                                Button("Rename", systemImage: "pencil") {
                                    renameDraft = rep.name
                                    renameTarget = rep
                                }
                                Divider()
                                Button("Delete", systemImage: "trash", role: .destructive) {
                                    deleteTarget = rep
                                }
                            } label: {
                                Image(systemName: "ellipsis.circle")
                                    .font(.title3)
                                    .foregroundStyle(palette.textSecondary)
                            }
                        }

                        HStack(spacing: 8) {
                            Button {
                                appState.activeRepertoireId = rep.id
                                appState.activeTab = .build
                            } label: {
                                Label("Explore", systemImage: "square.grid.2x2")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(palette.textPrimary)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 8)
                                    .background(palette.secondary, in: RoundedRectangle(cornerRadius: 9))
                            }
                            .buttonStyle(.plain)

                            Button {
                                appState.launchPractice(repertoireId: rep.id)
                            } label: {
                                Label("Practice", systemImage: "play.fill")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(palette.accentForeground)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 8)
                                    .background(palette.accent, in: RoundedRectangle(cornerRadius: 9))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(14)
                    .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
                }
            }
        }
    }

    private var newRepertoireSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Starter Template")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)

                        Menu {
                            Button("Empty Repertoire") {
                                selectedStarterId = "empty"
                                newPgn = ""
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
                                Text(StarterOpening.all.first(where: { $0.id == selectedStarterId })?.title ?? "Empty Repertoire")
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
                        Text("Name")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textSecondary)
                        TextField("e.g. Caro-Kann Defense", text: $newName)
                            .padding(12)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                            .foregroundStyle(palette.textPrimary)
                    }

                    Picker("Side", selection: $newSide) {
                        Text("White").tag(Side.white)
                        Text("Black").tag(Side.black)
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
                        Task { await createCustomRepertoire() }
                    } label: {
                        HStack {
                            if creating { ProgressView().tint(palette.accentForeground) }
                            Text(creating ? "Creating…" : "Create Repertoire")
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
            .navigationTitle("New Repertoire")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { newModalPresented = false }
                }
            }
        }
    }

    private func addStarter(_ starter: StarterOpening) async {
        do {
            let cleanTitle = starter.title.components(separatedBy: " — ").first ?? starter.title
            let created = try await OvertureAPIClient.shared.createRepertoire(name: cleanTitle, side: starter.side)
            _ = try await OvertureAPIClient.shared.importPgn(repertoireId: created.repertoire.id, pgn: starter.pgn, chapterName: cleanTitle)
            await appState.refreshWorkspace()
            appState.activeRepertoireId = created.repertoire.id
            appState.showToast("Added \(cleanTitle).", tone: .sage)
        } catch let err as APIError where err.statusCode == 402 {
            appState.openSettings(tab: .subscription)
            appState.showToast(err.message, tone: .brass)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func createCustomRepertoire() async {
        let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        creating = true
        defer { creating = false }

        do {
            let created = try await OvertureAPIClient.shared.createRepertoire(name: trimmed, side: newSide)
            let pgnTrimmed = newPgn.trimmingCharacters(in: .whitespacesAndNewlines)
            if !pgnTrimmed.isEmpty {
                _ = try await OvertureAPIClient.shared.importPgn(repertoireId: created.repertoire.id, pgn: pgnTrimmed, chapterName: trimmed)
            }
            await appState.refreshWorkspace()
            appState.activeRepertoireId = created.repertoire.id
            newModalPresented = false
            newName = ""
            newPgn = ""
            selectedStarterId = "empty"
            appState.showToast("Created \(trimmed).", tone: .sage)
        } catch let err as APIError where err.statusCode == 402 {
            newModalPresented = false
            appState.openSettings(tab: .subscription)
            appState.showToast(err.message, tone: .brass)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func commitRename(_ rep: RepertoireSummary) async {
        let trimmed = renameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        renameTarget = nil
        guard !trimmed.isEmpty, trimmed != rep.name else { return }
        do {
            try await OvertureAPIClient.shared.renameRepertoire(id: rep.id, name: trimmed)
            await appState.refreshWorkspace()
            appState.showToast("Renamed to \(trimmed).", tone: .sage)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func commitDelete(_ rep: RepertoireSummary) async {
        deleteTarget = nil
        do {
            try await OvertureAPIClient.shared.deleteRepertoire(id: rep.id)
            await appState.refreshWorkspace()
            appState.showToast("Deleted \(rep.name).", tone: .brass)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }
}
