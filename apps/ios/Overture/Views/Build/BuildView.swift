import os
import SwiftUI
import UniformTypeIdentifiers
import OvertureCore

private let buildLogger = Logger(subsystem: "com.cmcgrowth.overture", category: "Build")

private struct HistoryNode: Equatable {
    let fen: String
    let san: String?
    let uci: String?
    let from: String?
    let to: String?
}

public struct BuildView: View {
    private enum InspectorTab: String, CaseIterable {
        case explorer = "Opening Book"
        case hyperion = "Hyperion"
        case notes = "Notes"
    }

    @Environment(AppState.self) private var appState
    @Environment(\.overturePalette) private var palette
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    @State private var selectedSide: Side = .white
    @State private var orientation: Side = .white
    @State private var autoSave = false
    @AppStorage("overture_show_saved_arrows_v1") private var showSavedArrows = true
    @State private var inspectorTab: InspectorTab = .explorer

    @State private var detail: RepertoireDetailResponse?
    @State private var loadingDetail = false
    @State private var skipNextResetForRepId: String?

    @State private var history: [HistoryNode] = [HistoryNode(fen: START_CANONICAL_FEN, san: nil, uci: nil, from: nil, to: nil)]
    @State private var cursor = 0
    @State private var boardSideHeight: CGFloat = 340

    // Opening Explorer (Lichess)
    @State private var lichessSource: LichessSource = .masters
    @State private var lichessData: LichessExplorerResponse?
    @State private var loadingLichess = false

    // Hyperion SSE
    @State private var analysis: HyperionAnalysisResponse?
    @State private var analyzing = false
    @State private var streamingDepth: Int?
    @State private var targetAnalysisDepth: Int?
    @State private var showEngineArrow = true
    @State private var analysisTask: Task<Void, Never>?

    // Notes, Bookmarks & Saving
    @State private var commentDraft = ""
    @State private var chapterNameDraft = ""
    @State private var chapterPromptPresented = false
    @State private var savingLine = false
    @State private var pgnImportPresented = false
    @State private var pgnText = ""
    @State private var exportedPgnItem: ExportedPgnDocument?

    public init() {}

    private var currentNode: HistoryNode {
        history[min(max(0, cursor), history.count - 1)]
    }

    private var currentFen: String {
        currentNode.fen
    }

    private var sideRepertoires: [RepertoireSummary] {
        appState.repertoires.filter { $0.side == selectedSide }
    }

    private var activeGraph: RepertoireGraph? {
        guard let detail else { return nil }
        return RepertoireGraph(
            RepertoireGraphData(
                id: detail.repertoire.id,
                name: detail.repertoire.name,
                side: detail.repertoire.side,
                startFen: detail.repertoire.startFen,
                moves: detail.moves,
                chapters: detail.chapters.map { $0.toCore() }
            )
        )
    }

    private var savedOutgoingMoves: [RepertoireMoveEdge] {
        activeGraph?.getOutgoingMoves(currentFen) ?? []
    }

    private var savedOutgoingUciSet: Set<String> {
        Set(savedOutgoingMoves.map { $0.uci.lowercased() })
    }

    private var activeEdgeInRepertoire: RepertoireMoveEdge? {
        guard cursor > 0, let uci = currentNode.uci else { return nil }
        let prevFen = history[cursor - 1].fen
        return activeGraph?.getEdge(fromFen: prevFen, uci: uci)
    }

    private var isSavedPlayerTurn: Bool {
        isPlayerTurn(fen: currentFen, repertoireSide: selectedSide)
    }

    private var lastMovePair: (from: String, to: String)? {
        guard let from = currentNode.from, let to = currentNode.to else { return nil }
        return (from, to)
    }

    private var unsavedMoveCount: Int {
        let upper = min(cursor, history.count - 1)
        guard upper >= 1 else { return 0 }
        guard let graph = activeGraph else { return upper }
        var missing = 0
        for idx in 1...upper {
            if let uci = history[idx].uci {
                if graph.getEdge(fromFen: history[idx - 1].fen, uci: uci) == nil {
                    missing += 1
                }
            }
        }
        return missing
    }

    private var boardArrows: [BoardOverlayArrow] {
        var out: [BoardOverlayArrow] = []
        var seen: Set<String> = []
        if let savedArrows = activeEdgeInRepertoire?.arrows {
            for arrow in savedArrows {
                let style: BoardOverlayArrow.ColorStyle
                switch arrow.color {
                case .sage: style = .sage
                case .crimson: style = .crimson
                default: style = .brass
                }
                seen.insert("\(arrow.from)-\(arrow.to)")
                out.append(BoardOverlayArrow(from: arrow.from, to: arrow.to, style: style))
            }
        }
        if showSavedArrows {
            let playerTurn = isSavedPlayerTurn
            for (idx, edge) in savedOutgoingMoves.prefix(4).enumerated() {
                let uci = edge.uci
                guard uci.count >= 4 else { continue }
                let from = String(uci.prefix(2))
                let to = String(uci.dropFirst(2).prefix(2))
                let key = "\(from)-\(to)"
                guard !seen.contains(key) else { continue }
                seen.insert(key)
                let style: BoardOverlayArrow.ColorStyle = playerTurn ? (idx == 0 ? .brass : .brassMuted) : .sage
                out.append(BoardOverlayArrow(from: from, to: to, style: style))
            }
        }
        if showEngineArrow,
           let best = analysis?.bestMoveUci,
           best.count >= 4 {
            let from = String(best.prefix(2))
            let to = String(best.dropFirst(2).prefix(2))
            out.append(BoardOverlayArrow(from: from, to: to, style: .engine))
        }
        return out
    }

    public var body: some View {
        Group {
            if horizontalSizeClass == .regular {
                HStack(alignment: .top, spacing: 18) {
                    boardColumn
                        .frame(maxWidth: 560)
                    ScrollView {
                        inspectorColumn
                    }
                    .frame(maxWidth: .infinity)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 16)
            } else {
                ScrollView {
                    VStack(spacing: 10) {
                        boardColumn
                        inspectorColumn
                    }
                    .padding(.horizontal, 14)
                    .padding(.bottom, 24)
                }
            }
        }
        .background(palette.canvas)
        .onAppear {
            syncInitialRepertoireSelection()
        }
        .onChange(of: appState.activeRepertoireId) { _, newId in
            handleActiveRepertoireChanged(newId)
        }
        .onChange(of: appState.pendingJumpToken) { _, _ in
            consumePendingChapterJumpIfNeeded()
        }
        .onChange(of: currentFen) { _, newFen in
            handlePositionChanged(newFen)
        }
        .onChange(of: lichessSource) { _, _ in
            Task { await fetchLichessExplorer(for: currentFen) }
        }
        .onChange(of: inspectorTab) { _, tab in
            if tab == .hyperion && analysis == nil && !analyzing && !appState.isSandboxMode {
                let initialDepth = (appState.entitlement?.isPro == true) ? 22 : 20
                startHyperionStream(depth: initialDepth)
            }
        }
        .task(id: "lichess-init-\(currentFen)-\(lichessSource.rawValue)") {
            await fetchLichessExplorer(for: currentFen)
        }
        .alert("Save Bookmark", isPresented: $chapterPromptPresented) {
            TextField("e.g. Marshall Attack Tabiya", text: $chapterNameDraft)
            Button("Save") {
                Task { await saveBookmark() }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Jump back to this exact position anytime in Build or Practice.")
        }
        .sheet(isPresented: $pgnImportPresented) {
            pgnImportSheet
        }
        .sheet(item: $exportedPgnItem) { doc in
            pgnExportSheet(doc)
        }
    }

    // MARK: - Board Column

    private var boardColumn: some View {
        VStack(spacing: 8) {
            // Repertoire Side Toggle + Opening Jumps + Practice
            repertoireToolbar

            // Flat Board + Optional Vertical EvalBar (matched height to board)
            HStack(alignment: .center, spacing: 8) {
                if let primary = analysis?.lines.first {
                    EvalBarView(
                        scoreWhiteCp: primary.scoreWhiteCp,
                        scoreWhiteMate: primary.scoreWhiteMate,
                        orientation: orientation,
                        vertical: true
                    )
                    .frame(height: max(120, boardSideHeight))
                }

                ChessboardView(
                    fen: currentFen,
                    orientation: orientation,
                    pieceStyle: appState.pieceStyle,
                    boardPreset: appState.boardPreset,
                    interactive: true,
                    lastMove: lastMovePair,
                    arrows: boardArrows,
                    onMove: { from, to, promo in
                        playBoardMove(from: from, to: to, promotion: promo)
                    }
                )
                .frame(maxHeight: horizontalSizeClass == .regular ? 520 : 390)
                .onGeometryChange(for: CGFloat.self) { proxy in
                    min(proxy.size.width, proxy.size.height)
                } action: { newHeight in
                    if newHeight > 0 {
                        boardSideHeight = newHeight
                    }
                }
            }

            // Docked Saved Moves Bar directly under the board (always visible above the fold)
            savedMovesDock

            // Compact Unified Transport & Move Breadcrumbs Bar
            compactTransportAndTrailBar
        }
    }

    private var savedMovesDock: some View {
        HStack(spacing: 8) {
            if appState.isSandboxMode {
                Button {
                    appState.exitGuestToSignIn()
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "person.crop.circle.badge.plus")
                            .font(.caption.weight(.semibold))
                        Text("Sign in to save your opening lines & arrows")
                            .font(.caption.weight(.medium))
                            .lineLimit(1)
                    }
                    .foregroundStyle(palette.accent)
                }
                .buttonStyle(.plain)
                Spacer()
            } else {
                HStack(spacing: 5) {
                    Circle()
                        .fill(isSavedPlayerTurn ? palette.accent : palette.sage)
                        .frame(width: 7, height: 7)
                    Text(isSavedPlayerTurn ? "Your move" : "Covered")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(isSavedPlayerTurn ? palette.accent : palette.sage)
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                }

                if savedOutgoingMoves.isEmpty {
                    Text(cursor == 0 ? "Play move" : "End of line")
                        .font(.caption2)
                        .foregroundStyle(palette.textSecondary)
                        .lineLimit(1)
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(Array(savedOutgoingMoves.enumerated()), id: \.element.id) { idx, edge in
                                Button {
                                    playUciMove(edge.uci)
                                } label: {
                                    HStack(spacing: 3) {
                                        if idx == 0 {
                                            Text("★")
                                                .font(.system(size: 9, weight: .bold))
                                                .foregroundStyle(isSavedPlayerTurn ? palette.accent : palette.sage)
                                        }
                                        Text(edge.san)
                                            .font(OvertureTypography.mono(12.5, weight: .bold))
                                            .foregroundStyle(palette.textPrimary)
                                    }
                                    .padding(.horizontal, 9)
                                    .padding(.vertical, 5)
                                    .background(
                                        idx == 0
                                            ? (isSavedPlayerTurn ? palette.accentSoft : palette.sageSoft)
                                            : palette.secondary,
                                        in: Capsule()
                                    )
                                    .overlay(
                                        Capsule().strokeBorder(
                                            idx == 0
                                                ? (isSavedPlayerTurn ? palette.accent.opacity(0.45) : palette.sage.opacity(0.45))
                                                : palette.hairline,
                                            lineWidth: 1
                                        )
                                    )
                                }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    Button("Open Notes", systemImage: "note.text") {
                                        playUciMove(edge.uci)
                                        inspectorTab = .notes
                                    }
                                    if detail?.repertoire.side == selectedSide {
                                        Button("Remove Move", systemImage: "trash", role: .destructive) {
                                            Task { await deleteSavedEdge(edge) }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(minLength: 2)

                HStack(spacing: 5) {
                    if unsavedMoveCount > 0 {
                        Button {
                            Task { await saveCurrentLine() }
                        } label: {
                            HStack(spacing: 4) {
                                if savingLine {
                                    ProgressView().scaleEffect(0.65).tint(palette.accentForeground)
                                } else {
                                    Image(systemName: "plus")
                                        .font(.system(size: 10.5, weight: .bold))
                                }
                                Text("Save \(unsavedMoveCount)")
                                    .font(.caption2.weight(.bold))
                                    .lineLimit(1)
                                    .fixedSize(horizontal: true, vertical: false)
                            }
                            .foregroundStyle(palette.accentForeground)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(palette.accent, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .disabled(savingLine)
                    }

                    Button {
                        showSavedArrows.toggle()
                    } label: {
                        Image(systemName: "arrow.up.right")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(showSavedArrows ? palette.accent : palette.textSecondary)
                            .frame(width: 27, height: 27)
                            .background(showSavedArrows ? palette.accentSoft : palette.secondary, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Toggle saved move arrows")

                    Button {
                        autoSave.toggle()
                        if autoSave && unsavedMoveCount > 0 {
                            Task { await saveCurrentLine() }
                        }
                    } label: {
                        Image(systemName: autoSave ? "bolt.fill" : "bolt")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(autoSave ? palette.sage : palette.textSecondary)
                            .frame(width: 27, height: 27)
                            .background(autoSave ? palette.sageSoft : palette.secondary, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Toggle Auto-Save")

                    Button {
                        chapterNameDraft = lichessData?.data.opening?.name ?? ""
                        chapterPromptPresented = true
                    } label: {
                        Image(systemName: "bookmark.fill")
                            .font(.system(size: 11))
                            .foregroundStyle(palette.accent)
                            .frame(width: 27, height: 27)
                            .background(palette.secondary, in: Circle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Save Bookmark")
                }
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(palette.elevated, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
    }

    private var compactTransportAndTrailBar: some View {
        HStack(spacing: 6) {
            HStack(spacing: 1) {
                transportButton(icon: "backward.end.fill", label: "Start", disabled: cursor == 0) {
                    jumpToCursor(0)
                }
                transportButton(icon: "chevron.left", label: "Back", disabled: cursor == 0) {
                    jumpToCursor(cursor - 1)
                }
                transportButton(icon: "chevron.right", label: "Forward", disabled: cursor >= history.count - 1) {
                    jumpToCursor(cursor + 1)
                }
                transportButton(icon: "arrow.up.arrow.down", label: "Flip", disabled: false) {
                    orientation = orientation.opposite
                }
                if detail != nil {
                    transportButton(icon: "scope", label: "Find Gap", disabled: false) {
                        jumpToNextGap()
                    }
                }
            }

            Divider()
                .frame(height: 18)
                .overlay(palette.hairline)

            moveBreadcrumbs
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 5)
        .overtureGlass(in: Capsule())
    }

    private var repertoireToolbar: some View {
        HStack(spacing: 8) {
            // Single Unified Side Selector
            HStack(spacing: 2) {
                sidePill(.white, label: "White")
                sidePill(.black, label: "Black")
            }
            .padding(3)
            .background(palette.secondary, in: Capsule())

            if !appState.isSandboxMode, let chapters = detail?.chapters, !chapters.isEmpty {
                Menu {
                    Button {
                        jumpToCursor(0)
                    } label: {
                        Label("Starting Position", systemImage: "house")
                    }
                    Divider()
                    ForEach(chapters) { ch in
                        Button {
                            jumpToChapter(ch)
                        } label: {
                            HStack {
                                Text(ch.name)
                                if currentFen == ch.entryFen {
                                    Image(systemName: "checkmark")
                                }
                            }
                        }
                    }
                } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "bookmark.fill")
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.accent)
                        Text("Openings")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(palette.textPrimary)
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.system(size: 10))
                            .foregroundStyle(palette.textSecondary)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(palette.elevated, in: Capsule())
                    .overlay(Capsule().strokeBorder(palette.hairline, lineWidth: 1))
                }
            } else if appState.isSandboxMode {
                Text("Guest Explorer")
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)
                    .lineLimit(1)
            }

            Spacer(minLength: 4)

            if let repId = detail?.repertoire.id, detail?.repertoire.side == selectedSide {
                Button {
                    appState.launchPractice(repertoireId: repId)
                } label: {
                    Label("Practice", systemImage: "play.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accent)
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.horizontal, 11)
                        .padding(.vertical, 6)
                        .background(palette.accentSoft, in: Capsule())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func sidePill(_ side: Side, label: String) -> some View {
        let active = selectedSide == side
        return Button {
            selectedSide = side
            orientation = side
            if let existing = appState.repertoireForSide(side) {
                appState.activeRepertoireId = existing.id
            } else {
                detail = nil
                history = [HistoryNode(fen: START_CANONICAL_FEN, san: nil, uci: nil, from: nil, to: nil)]
                cursor = 0
            }
        } label: {
            HStack(spacing: 5) {
                Circle()
                    .fill(side == .white ? Color(hex: 0xF4F3EF) : Color(hex: 0x1E2127))
                    .overlay(Circle().strokeBorder(palette.strongBorder, lineWidth: 1))
                    .frame(width: 9, height: 9)
                Text(label)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
            }
            .foregroundStyle(active ? palette.textPrimary : palette.textSecondary)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(active ? palette.elevated : Color.clear, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func transportButton(icon: String, label: String, disabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(disabled ? palette.textSecondary.opacity(0.35) : palette.textPrimary)
                .padding(.horizontal, 7)
                .padding(.vertical, 5)
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .accessibilityLabel(label)
    }

    private var moveBreadcrumbs: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 5) {
                    Button {
                        jumpToCursor(0)
                    } label: {
                        Text("Start")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(cursor == 0 ? palette.accent : palette.textSecondary)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(cursor == 0 ? palette.accentSoft : palette.secondary, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .id(0)

                    ForEach(Array(history.indices.dropFirst()), id: \.self) { idx in
                        let node = history[idx]
                        let isCurrent = idx == cursor
                        let moveNum = (idx + 1) / 2
                        let prefix = idx % 2 == 1 ? "\(moveNum)." : ""
                        let label = "\(prefix)\(node.san ?? node.uci ?? "")"

                        Button {
                            jumpToCursor(idx)
                        } label: {
                            Text(label)
                                .font(OvertureTypography.mono(12, weight: isCurrent ? .bold : .medium))
                                .foregroundStyle(isCurrent ? palette.accent : palette.textPrimary)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 4)
                                .background(
                                    isCurrent ? palette.accentSoft : palette.elevated,
                                    in: RoundedRectangle(cornerRadius: 7, style: .continuous)
                                )
                        }
                        .buttonStyle(.plain)
                        .id(idx)
                    }
                }
            }
            .onChange(of: cursor) { _, newCursor in
                withAnimation(.easeOut(duration: 0.2)) {
                    proxy.scrollTo(newCursor, anchor: .trailing)
                }
            }
        }
    }

    // MARK: - Inspector Column

    private var inspectorColumn: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("Inspector", selection: $inspectorTab) {
                ForEach(InspectorTab.allCases, id: \.self) { tab in
                    Text(tab.rawValue).tag(tab)
                }
            }
            .pickerStyle(.segmented)

            // Selected Inspector Panel
            VStack(alignment: .leading, spacing: 12) {
                switch inspectorTab {
                case .explorer:
                    explorerPanel
                case .hyperion:
                    HyperionSectionView(
                        currentFen: currentFen,
                        entitlement: appState.entitlement,
                        engineVersion: appState.health?.hyperion.version ?? "Hyperion",
                        analysis: analysis,
                        analyzing: analyzing,
                        streamingDepth: streamingDepth,
                        targetDepth: targetAnalysisDepth,
                        showArrow: showEngineArrow,
                        isSandbox: appState.isSandboxMode,
                        existingMovesFromCurrent: savedOutgoingUciSet,
                        onToggleArrow: { showEngineArrow = $0 },
                        onAnalyzeDepth: { d in startHyperionStream(depth: d) },
                        onStop: { stopHyperionStream() },
                        onPlayUci: { uci in playUciMove(uci) },
                        onSaveUci: { uci in Task { await playAndSaveUci(uci) } },
                        onOpenSubscription: { appState.openSettings(tab: .subscription) },
                        onRequestSignIn: { appState.exitGuestToSignIn() }
                    )
                case .notes:
                    notesPanel
                }
            }
            .padding(14)
            .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(palette.hairline, lineWidth: 1))
        }
    }

    private var explorerPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                if let opening = lichessData?.data.opening {
                    Text("\(opening.eco) · \(opening.name)")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accent)
                        .lineLimit(1)
                } else {
                    Text("Opening Explorer")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                }

                Spacer()

                Picker("Database", selection: $lichessSource) {
                    ForEach(LichessSource.allCases, id: \.self) { src in
                        Text(src.label).tag(src)
                    }
                }
                .pickerStyle(.segmented)
                .frame(width: 140)
            }

            if loadingLichess && lichessData == nil {
                HStack(spacing: 8) {
                    ProgressView().scaleEffect(0.8).tint(palette.accent)
                    Text("Loading master games…")
                        .font(.footnote)
                        .foregroundStyle(palette.textSecondary)
                }
                .padding(.vertical, 12)
            } else if let moves = lichessData?.data.moves, !moves.isEmpty {
                VStack(spacing: 7) {
                    ForEach(moves.prefix(12)) { mv in
                        let total = max(1, mv.totalGames)
                        let wPct = Double(mv.white) / Double(total)
                        let dPct = Double(mv.draws) / Double(total)
                        let saved = savedOutgoingUciSet.contains(mv.uci.lowercased())

                        HStack(spacing: 10) {
                            Button {
                                playUciMove(mv.uci)
                            } label: {
                                HStack(spacing: 10) {
                                    Text(mv.san)
                                        .font(OvertureTypography.mono(13.5, weight: .bold))
                                        .foregroundStyle(palette.textPrimary)
                                        .frame(width: 54, alignment: .leading)

                                    VStack(alignment: .leading, spacing: 3) {
                                        GeometryReader { geo in
                                            HStack(spacing: 0) {
                                                Rectangle().fill(Color(hex: 0xECEAE2)).frame(width: geo.size.width * wPct)
                                                Rectangle().fill(Color(hex: 0x7A7E87)).frame(width: geo.size.width * dPct)
                                                Rectangle().fill(Color(hex: 0x22262E))
                                            }
                                        }
                                        .frame(height: 6)
                                        .clipShape(Capsule())

                                        HStack {
                                            Text("\(mv.totalGames) games")
                                            Spacer()
                                            Text("\(Int((wPct * 100).rounded()))% / \(Int((dPct * 100).rounded()))%")
                                        }
                                        .font(OvertureTypography.mono(10, weight: .regular))
                                        .foregroundStyle(palette.textSecondary)
                                    }
                                }
                            }
                            .buttonStyle(.plain)

                            Button {
                                Task { await playAndSaveUci(mv.uci) }
                            } label: {
                                Image(systemName: saved ? "checkmark" : "plus")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundStyle(saved ? palette.sage : palette.textPrimary)
                                    .frame(width: 28, height: 28)
                                    .background(saved ? palette.sageSoft : palette.secondary, in: Circle())
                            }
                            .buttonStyle(.plain)
                            .disabled(saved)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 7)
                        .background(palette.secondary.opacity(0.65), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
            } else {
                Text("No master games reached this exact position yet — play any move or ask Hyperion.")
                    .font(.footnote)
                    .foregroundStyle(palette.textSecondary)
                    .padding(.vertical, 8)
            }
        }
    }

    private var notesPanel: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let edge = activeEdgeInRepertoire {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Move \(edge.san)")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)

                    HStack(spacing: 8) {
                        ForEach([(1, "!"), (2, "?"), (3, "!!"), (5, "!?"), (6, "?!")], id: \.0) { code, sym in
                            let selected = edge.nags?.contains(code) == true
                            Button {
                                Task { await toggleMoveSymbol(code: code, on: edge) }
                            } label: {
                                Text(sym)
                                    .font(OvertureTypography.mono(13, weight: .bold))
                                    .foregroundStyle(selected ? palette.accentForeground : palette.textPrimary)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 6)
                                    .background(selected ? palette.accent : palette.secondary, in: Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    TextEditor(text: $commentDraft)
                        .frame(minHeight: 84)
                        .scrollContentBackground(.hidden)
                        .padding(8)
                        .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .foregroundStyle(palette.textPrimary)

                    Button("Save Note") {
                        Task { await saveMoveComment(edge) }
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accentForeground)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(palette.accent, in: Capsule())
                }
            } else {
                Text("Select or save a move on the board to write move notes and annotations.")
                    .font(.footnote)
                    .foregroundStyle(palette.textSecondary)
            }

            Divider().overlay(palette.hairline)

            // Bookmarks List
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Saved Bookmarks")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Spacer()
                    if !appState.isSandboxMode {
                        Button("+ Bookmark") {
                            chapterNameDraft = lichessData?.data.opening?.name ?? ""
                            chapterPromptPresented = true
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accent)
                    }
                }

                if let chapters = detail?.chapters, !chapters.isEmpty {
                    ForEach(chapters) { ch in
                        HStack {
                            Button {
                                jumpToChapter(ch)
                            } label: {
                                HStack {
                                    Text(ch.name)
                                        .font(.subheadline)
                                        .foregroundStyle(palette.textPrimary)
                                    Spacer()
                                    Text("ply \(ch.entryPly)")
                                        .font(OvertureTypography.mono(11))
                                        .foregroundStyle(palette.textSecondary)
                                }
                            }
                            .buttonStyle(.plain)

                            Button {
                                Task { await deleteBookmark(ch.id) }
                            } label: {
                                Image(systemName: "trash")
                                    .font(.caption)
                                    .foregroundStyle(palette.crimson)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(10)
                        .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                } else {
                    Text("No bookmarks saved yet.")
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
            }

            if !appState.isSandboxMode, let repId = detail?.repertoire.id {
                Divider().overlay(palette.hairline)
                HStack(spacing: 10) {
                    Button {
                        pgnImportPresented = true
                    } label: {
                        Label("Import PGN", systemImage: "square.and.arrow.down")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(palette.secondary, in: Capsule())
                    }
                    .buttonStyle(.plain)

                    Button {
                        Task { await exportCurrentPgn(repId: repId) }
                    } label: {
                        Label("Export PGN", systemImage: "square.and.arrow.up")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.textPrimary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(palette.secondary, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: - Actions & Networking

    private func syncInitialRepertoireSelection() {
        if let activeId = appState.activeRepertoireId,
           let rep = appState.repertoires.first(where: { $0.id == activeId }) {
            selectedSide = rep.side
            orientation = rep.side
            Task { await loadRepertoire(id: activeId, preserveCursor: false) }
        }
    }

    private func handleActiveRepertoireChanged(_ newId: String?) {
        guard !appState.isSandboxMode, let newId else {
            detail = nil
            return
        }
        let preserve = (skipNextResetForRepId == newId)
        if preserve { skipNextResetForRepId = nil }
        Task { await loadRepertoire(id: newId, preserveCursor: preserve) }
    }

    private func loadRepertoire(id: String, preserveCursor: Bool) async {
        loadingDetail = true
        defer { loadingDetail = false }
        buildLogger.info("Loading repertoire \(id, privacy: .public) (preserveCursor: \(preserveCursor))")

        do {
            let fetched = try await OvertureAPIClient.shared.getRepertoire(id: id)
            detail = fetched
            appState.offlineStore.upsertRepertoireDetail(fetched)
            buildLogger.info("Loaded repertoire \(id, privacy: .public): \(fetched.moves.count) moves")
            if !consumePendingChapterJumpIfNeeded() && !preserveCursor {
                selectedSide = fetched.repertoire.side
                orientation = fetched.repertoire.side
                history = [HistoryNode(fen: fetched.repertoire.startFen, san: nil, uci: nil, from: nil, to: nil)]
                cursor = 0
            }
        } catch {
            buildLogger.warning("Remote repertoire fetch failed for \(id, privacy: .public): \(error.localizedDescription, privacy: .public)")
            if let local = appState.offlineStore.loadRepertoireDetail(id: id) {
                detail = local
                buildLogger.info("Loaded cached offline repertoire \(id, privacy: .public): \(local.moves.count) moves")
                if !consumePendingChapterJumpIfNeeded() && !preserveCursor {
                    selectedSide = local.repertoire.side
                    orientation = local.repertoire.side
                    history = [HistoryNode(fen: local.repertoire.startFen, san: nil, uci: nil, from: nil, to: nil)]
                    cursor = 0
                }
            }
        }
        commentDraft = activeEdgeInRepertoire?.comment ?? ""
    }

    @discardableResult
    private func consumePendingChapterJumpIfNeeded() -> Bool {
        guard let targetId = appState.pendingJumpChapterId,
              let detail,
              let chapter = detail.chapters.first(where: { $0.id == targetId }) else {
            return false
        }
        appState.pendingJumpChapterId = nil
        selectedSide = detail.repertoire.side
        orientation = detail.repertoire.side
        jumpToChapter(chapter, quiet: true)
        return true
    }

    private func playBoardMove(from: Square, to: Square, promotion: PieceType?) {
        guard let pos = ChessPosition(fen: currentFen),
              let result = pos.apply(from: from, to: to, promotion: promotion) else {
            return
        }
        let nextPos = result.position
        let info = result.info
        let isCapture = pos[to] != nil || (pos[from]?.type == .pawn && from.file != to.file)
        FeedbackEngine.shared.playMove(isCapture: isCapture, isCheck: nextPos.isInCheck)

        appendHistoryNode(
            HistoryNode(
                fen: info.toFen,
                san: info.san,
                uci: info.uci,
                from: from.algebraic,
                to: to.algebraic
            )
        )
    }

    private func playUciMove(_ uci: String) {
        guard let pos = ChessPosition(fen: currentFen),
              let result = pos.apply(uci) else { return }
        let info = result.info
        let fromSq = String(info.uci.prefix(2))
        let toSq = String(info.uci.dropFirst(2).prefix(2))
        let isCapture = Square(algebraic: toSq).flatMap { pos[$0] } != nil
        FeedbackEngine.shared.playMove(isCapture: isCapture, isCheck: result.position.isInCheck)

        appendHistoryNode(
            HistoryNode(fen: info.toFen, san: info.san, uci: info.uci, from: fromSq, to: toSq)
        )
    }

    private func appendHistoryNode(_ node: HistoryNode) {
        var next = Array(history.prefix(cursor + 1))
        next.append(node)
        history = next
        cursor = next.count - 1
        if autoSave && !appState.isSandboxMode {
            Task { await saveCurrentLine() }
        }
    }

    private func jumpToCursor(_ idx: Int) {
        let clamped = min(max(0, idx), history.count - 1)
        if clamped != cursor {
            cursor = clamped
            FeedbackEngine.shared.playNavTick()
        }
    }

    private func jumpToChapter(_ ch: ChapterItem, quiet: Bool = false) {
        let rootFen = detail?.repertoire.startFen ?? START_CANONICAL_FEN
        var nextHistory: [HistoryNode] = [HistoryNode(fen: rootFen, san: nil, uci: nil, from: nil, to: nil)]
        var current = rootFen
        for uci in ch.entryMovesUci {
            if let played = applyMove(fen: current, move: uci) {
                nextHistory.append(
                    HistoryNode(
                        fen: played.toFen,
                        san: played.san,
                        uci: played.uci,
                        from: String(played.uci.prefix(2)),
                        to: String(played.uci.dropFirst(2).prefix(2))
                    )
                )
                current = played.toFen
            }
        }
        if nextHistory.count == 1 && ch.entryFen != rootFen {
            nextHistory = [HistoryNode(fen: ch.entryFen, san: nil, uci: nil, from: nil, to: nil)]
        }
        history = nextHistory
        cursor = nextHistory.count - 1
        if !quiet {
            FeedbackEngine.shared.playNavTick()
        }
    }

    private func jumpToNextGap() {
        guard let graph = activeGraph else { return }
        if let gapFromHere = graph.findFirstGap(fromFen: currentFen), !gapFromHere.pathFromOrigin.isEmpty {
            var nextHistory = Array(history.prefix(cursor + 1))
            for edge in gapFromHere.pathFromOrigin {
                nextHistory.append(
                    HistoryNode(
                        fen: edge.toFen,
                        san: edge.san,
                        uci: edge.uci,
                        from: String(edge.uci.prefix(2)),
                        to: String(edge.uci.dropFirst(2).prefix(2))
                    )
                )
            }
            history = nextHistory
            cursor = nextHistory.count - 1
            FeedbackEngine.shared.playMove()
            return
        }
        if let rootGap = graph.findFirstGap(fromFen: nil), !rootGap.pathFromOrigin.isEmpty {
            var nextHistory = [HistoryNode(fen: graph.startFen, san: nil, uci: nil, from: nil, to: nil)]
            for edge in rootGap.pathFromOrigin {
                nextHistory.append(
                    HistoryNode(
                        fen: edge.toFen,
                        san: edge.san,
                        uci: edge.uci,
                        from: String(edge.uci.prefix(2)),
                        to: String(edge.uci.dropFirst(2).prefix(2))
                    )
                )
            }
            history = nextHistory
            cursor = nextHistory.count - 1
            FeedbackEngine.shared.playMove()
            return
        }
        appState.showToast("No missing responses found in this repertoire.", tone: .sage)
    }

    private func handlePositionChanged(_ newFen: String) {
        commentDraft = activeEdgeInRepertoire?.comment ?? ""
        stopHyperionStream()
        analysis = nil

        if inspectorTab == .hyperion && !appState.isSandboxMode {
            let initialDepth = (appState.entitlement?.isPro == true) ? 22 : 20
            startHyperionStream(depth: initialDepth)
        }
    }

    private func fetchLichessExplorer(for fen: String) async {
        loadingLichess = true
        defer { loadingLichess = false }
        if let res = try? await OvertureAPIClient.shared.getLichessExplorer(fen: fen, source: lichessSource, topGames: 4) {
            lichessData = res
        }
    }

    private func startHyperionStream(depth: Int) {
        stopHyperionStream()
        let targetFen = currentFen
        analyzing = true
        streamingDepth = 0
        targetAnalysisDepth = depth

        analysisTask = Task {
            do {
                let stream = await OvertureAPIClient.shared.streamHyperionAnalysis(fen: targetFen, depth: depth)
                for try await event in stream {
                    guard !Task.isCancelled else { break }
                    switch event {
                    case .progress(let partial):
                        self.analysis = partial
                        self.streamingDepth = partial.depth
                    case .result(let finalRes):
                        self.analysis = finalRes
                        self.streamingDepth = finalRes.depth
                        self.analyzing = false
                        if finalRes.creditConsumed {
                            await appState.refreshAccountOnly()
                        }
                    }
                }
                if !Task.isCancelled {
                    analyzing = false
                }
            } catch let err as APIError {
                analyzing = false
                if err.statusCode == 402 {
                    appState.showToast(err.message, tone: .brass)
                    appState.openSettings(tab: .subscription)
                } else {
                    appState.showToast(err.message, tone: .crimson)
                }
            } catch {
                analyzing = false
            }
        }
    }

    private func stopHyperionStream() {
        analysisTask?.cancel()
        analysisTask = nil
        analyzing = false
    }

    private func saveCurrentLine() async {
        if appState.isSandboxMode {
            appState.showToast("Sign in to save your opening lines.", tone: .brass)
            appState.exitGuestToSignIn()
            return
        }
        let upper = min(cursor, history.count - 1)
        guard upper >= 1 else { return }

        savingLine = true
        defer { savingLine = false }

        do {
            let hadMatchingRep = (detail?.repertoire.side == selectedSide)
            let repId = try await appState.ensureRepertoireId(for: selectedSide)
            if !hadMatchingRep {
                skipNextResetForRepId = repId
            }

            let graph = (detail?.repertoire.id == repId) ? activeGraph : nil
            var savedCount = 0
            for idx in 1...upper {
                guard let uci = history[idx].uci else { continue }
                let fromFen = history[idx - 1].fen
                if graph?.getEdge(fromFen: fromFen, uci: uci) == nil {
                    _ = try await OvertureAPIClient.shared.addMove(repertoireId: repId, fromFen: fromFen, move: uci)
                    savedCount += 1
                }
            }

            skipNextResetForRepId = repId
            await loadRepertoire(id: repId, preserveCursor: true)
            await appState.refreshWorkspace()
            if savedCount > 0 {
                appState.showToast("Saved \(savedCount) move\(savedCount == 1 ? "" : "s").", tone: .sage)
            }
        } catch let err as APIError where err.statusCode == 402 {
            appState.showToast(err.message, tone: .brass)
            appState.openSettings(tab: .subscription)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func playAndSaveUci(_ uci: String) async {
        playUciMove(uci)
        if !autoSave {
            await saveCurrentLine()
        }
    }

    private func deleteSavedEdge(_ edge: RepertoireMoveEdge) async {
        do {
            try await OvertureAPIClient.shared.deleteMove(repertoireId: edge.repertoireId, moveId: edge.id)
            skipNextResetForRepId = edge.repertoireId
            await loadRepertoire(id: edge.repertoireId, preserveCursor: true)
            await appState.refreshWorkspace()
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func toggleMoveSymbol(code: Int, on edge: RepertoireMoveEdge) async {
        var next = edge.nags ?? []
        if next.contains(code) {
            next.removeAll { $0 == code }
        } else {
            next.append(code)
        }
        do {
            _ = try await OvertureAPIClient.shared.updateMove(repertoireId: edge.repertoireId, moveId: edge.id, nags: next)
            await loadRepertoire(id: edge.repertoireId, preserveCursor: true)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func saveMoveComment(_ edge: RepertoireMoveEdge) async {
        do {
            _ = try await OvertureAPIClient.shared.updateMove(repertoireId: edge.repertoireId, moveId: edge.id, comment: commentDraft)
            await loadRepertoire(id: edge.repertoireId, preserveCursor: true)
            appState.showToast("Note saved.", tone: .sage)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func saveBookmark() async {
        let name = chapterNameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        do {
            if unsavedMoveCount > 0 {
                await saveCurrentLine()
            }
            let repId = try await appState.ensureRepertoireId(for: selectedSide)
            let ucis = history.dropFirst().prefix(cursor).compactMap(\.uci)
            _ = try await OvertureAPIClient.shared.createChapter(
                repertoireId: repId,
                name: name,
                entryFen: currentFen,
                entryPly: ucis.count,
                entryMovesUci: ucis
            )
            await loadRepertoire(id: repId, preserveCursor: true)
            await appState.refreshWorkspace()
            appState.showToast("Bookmark saved.", tone: .sage)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func deleteBookmark(_ chapterId: String) async {
        guard let repId = detail?.repertoire.id else { return }
        do {
            try await OvertureAPIClient.shared.deleteChapter(repertoireId: repId, chapterId: chapterId)
            await loadRepertoire(id: repId, preserveCursor: true)
            await appState.refreshWorkspace()
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func exportCurrentPgn(repId: String) async {
        do {
            let exported = try await OvertureAPIClient.shared.exportPgn(repertoireId: repId)
            exportedPgnItem = ExportedPgnDocument(title: exported.event, pgn: exported.pgn)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private var pgnImportSheet: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                Text("Paste a PGN with mainlines, variations, and notes to merge into \(detail?.repertoire.name ?? "this repertoire").")
                    .font(.subheadline)
                    .foregroundStyle(palette.textSecondary)

                TextEditor(text: $pgnText)
                    .font(OvertureTypography.mono(12))
                    .scrollContentBackground(.hidden)
                    .padding(10)
                    .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12))
                    .foregroundStyle(palette.textPrimary)

                Button {
                    Task {
                        guard let repId = detail?.repertoire.id else { return }
                        do {
                            let res = try await OvertureAPIClient.shared.importPgn(repertoireId: repId, pgn: pgnText, chapterName: nil)
                            pgnImportPresented = false
                            pgnText = ""
                            await loadRepertoire(id: repId, preserveCursor: true)
                            await appState.refreshWorkspace()
                            appState.showToast("Imported \(res.importedMoves) moves (\(res.newMoves) new).", tone: .sage)
                        } catch {
                            appState.showToast(error.localizedDescription, tone: .crimson)
                        }
                    }
                } label: {
                    Text("Import Moves")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .foregroundStyle(palette.accentForeground)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12))
                }
                .disabled(pgnText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(20)
            .background(palette.elevated.ignoresSafeArea())
            .navigationTitle("Import PGN")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { pgnImportPresented = false }
                }
            }
        }
    }

    private func pgnExportSheet(_ doc: ExportedPgnDocument) -> some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 14) {
                ScrollView {
                    Text(doc.pgn)
                        .font(OvertureTypography.mono(12))
                        .foregroundStyle(palette.textPrimary)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(12)
                .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12))

                ShareLink(item: doc.pgn) {
                    Label("Share PGN", systemImage: "square.and.arrow.up")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .foregroundStyle(palette.accentForeground)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12))
                }
            }
            .padding(20)
            .background(palette.elevated.ignoresSafeArea())
            .navigationTitle(doc.title)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { exportedPgnItem = nil }
                }
            }
        }
    }
}

private struct ExportedPgnDocument: Identifiable {
    let id = UUID()
    let title: String
    let pgn: String
}
