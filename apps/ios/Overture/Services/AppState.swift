import Foundation
import Observation
import os
import SwiftUI
import OvertureCore

private let appLogger = Logger(subsystem: "com.cmcgrowth.overture", category: "AppState")

public enum AppTab: String, CaseIterable, Hashable, Identifiable {
    case build
    case practice
    case repertoires

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .build: return "Build"
        case .practice: return "Practice"
        case .repertoires: return "Repertoires"
        }
    }

    public var systemImage: String {
        switch self {
        case .build: return "square.grid.2x2"
        case .practice: return "flame"
        case .repertoires: return "books.vertical"
        }
    }
}

public enum SettingsTab: String, CaseIterable, Identifiable {
    case profile
    case security
    case themes
    case subscription

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .profile: return "Profile"
        case .security: return "Security"
        case .themes: return "Themes"
        case .subscription: return "Subscription"
        }
    }
}

public enum ToastTone: Sendable {
    case brass
    case sage
    case crimson
}

public struct ToastMessage: Identifiable, Equatable, Sendable {
    public let id = UUID()
    public let text: String
    public let tone: ToastTone
}

public struct DrillTarget: Equatable, Sendable {
    public var repertoireId: String?
    public var chapterId: String?
    public var durationMinutes: SessionDurationMinutes?
}

@MainActor
@Observable
public final class AppState {
    public enum AuthPhase: Equatable {
        case checking
        case signedOut
        case guestBoard
        case authenticated
    }

    public var authPhase: AuthPhase = .checking
    public var user: PublicUser?
    public var entitlement: EffectiveEntitlement?
    public var providers: [OAuthProviderLink] = []
    public var health: HealthResponse?

    public var repertoires: [RepertoireSummary] = []
    public var stats: StatsOverviewResponse?
    public var activeRepertoireId: String?
    public var isOffline = false
    public var pendingOfflineReviews = 0

    public var activeTab: AppTab = .build
    public var drillTarget: DrillTarget?
    public var drillTriggerToken = UUID()
    public var pendingJumpChapterId: String?
    public var pendingJumpToken = UUID()

    public var settingsPresented = false
    public var settingsTab: SettingsTab = .profile
    public var deletedBannerGuidance: [SubscriptionGuidanceItem]?

    public var themePref: ThemePref = .dark {
        didSet { UserDefaults.standard.set(themePref.rawValue, forKey: "overture_theme_pref_v1") }
    }
    public var boardPreset: BoardPreset = .walnut {
        didSet { UserDefaults.standard.set(boardPreset.rawValue, forKey: "overture_board_preset_v1") }
    }
    public var pieceStyle: PieceStyle = .classic {
        didSet { UserDefaults.standard.set(pieceStyle.rawValue, forKey: "overture_piece_style_v1") }
    }

    public var toast: ToastMessage?
    private var toastTask: Task<Void, Never>?

    public let offlineStore = OfflineSyncStore()
    public let storeKit = StoreKitManager()

    public init() {
        if let raw = UserDefaults.standard.string(forKey: "overture_theme_pref_v1"),
           let t = ThemePref(rawValue: raw) {
            self.themePref = t
        }
        if let raw = UserDefaults.standard.string(forKey: "overture_board_preset_v1"),
           let b = BoardPreset(rawValue: raw) {
            self.boardPreset = b
        }
        if let raw = UserDefaults.standard.string(forKey: "overture_piece_style_v1"),
           let p = PieceStyle(rawValue: raw) {
            self.pieceStyle = p
        }

        storeKit.onEntitlementUpdated = { [weak self] next in
            self?.entitlement = next
        }
        storeKit.startListening()
    }

    public var totalDueMoves: Int {
        stats?.totals.movesDue ?? repertoires.reduce(0) { $0 + $1.metrics.movesDue }
    }

    public var isSandboxMode: Bool {
        authPhase != .authenticated || user == nil
    }

    public func bootstrap() async {
        appLogger.info("bootstrap start")
        await OvertureAPIClient.shared.setOnUnauthorized { [weak self] in
            Task { @MainActor in
                self?.handleSignedOut()
            }
        }

        let healthTask = Task<HealthResponse?, Never> {
            try? await OvertureAPIClient.shared.getHealth()
        }

        let hasSession = await OvertureAPIClient.shared.hasStoredSession()
        appLogger.info("bootstrap hasStoredSession=\(hasSession)")
        if !hasSession {
            self.authPhase = .signedOut
            self.health = await healthTask.value
            return
        }

        do {
            let acc = try await OvertureAPIClient.shared.getAccount(silent401: true, timeoutInterval: 10)
            applyAccount(acc)
            self.authPhase = .authenticated
            appLogger.info("bootstrap authenticated user=\(acc.user.id, privacy: .public)")
            await refreshWorkspace()
            self.health = await healthTask.value
        } catch {
            appLogger.warning("bootstrap account fetch failed: \(error.localizedDescription, privacy: .public)")
            let cachedReps = offlineStore.loadSummaries()
            if !cachedReps.isEmpty {
                // Offline launch with cached user repertoires
                self.repertoires = cachedReps
                self.isOffline = true
                if activeRepertoireId == nil {
                    activeRepertoireId = cachedReps.first?.id
                }
                self.authPhase = .authenticated
                appLogger.info("bootstrap entered offline fallback with \(cachedReps.count) repertoires")
                WidgetSnapshotWriter.write(repertoires: cachedReps, stats: nil)
                showToast("Offline mode — studying from your local library.", tone: .brass)
            } else {
                self.authPhase = .signedOut
                appLogger.info("bootstrap no cached repertoires; returning to signedOut")
            }
            self.health = await healthTask.value
        }
    }

    public func completeAuthSession(_ session: AuthSessionResponse) async {
        appLogger.info("completeAuthSession user=\(session.user.id, privacy: .public)")
        self.user = session.user
        self.entitlement = session.entitlement
        applyAppearanceFromUser(session.user)
        self.authPhase = .authenticated
        self.activeTab = .build
        self.isOffline = false
        await refreshWorkspace()
        if let acc = try? await OvertureAPIClient.shared.getAccount(silent401: true, timeoutInterval: 10) {
            applyAccount(acc)
        }
    }

    public func enterGuestBoard() {
        self.authPhase = .guestBoard
        self.activeTab = .build
    }

    public func exitGuestToSignIn() {
        self.authPhase = .signedOut
    }

    public func refreshWorkspace() async {
        guard authPhase == .authenticated else { return }

        // Flush any queued offline drill reviews before pulling fresh metrics
        let flushed = await offlineStore.flushPendingReviews(using: OvertureAPIClient.shared)
        if flushed > 0 {
            showToast("Synced \(flushed) offline practice move\(flushed == 1 ? "" : "s").", tone: .sage)
        }
        pendingOfflineReviews = offlineStore.pendingReviewCount()

        do {
            async let repsTask = OvertureAPIClient.shared.listRepertoires()
            async let statsTask = OvertureAPIClient.shared.getStatsOverview()
            async let syncTask = try? OvertureAPIClient.shared.syncAll()

            let (fetchedReps, fetchedStats, fullSync) = try await (repsTask, statsTask, syncTask)
            self.isOffline = false
            self.repertoires = fetchedReps
            self.stats = fetchedStats

            if let fullSync {
                offlineStore.applyFullSync(fullSync)
            }

            if let current = activeRepertoireId, !fetchedReps.contains(where: { $0.id == current }) {
                activeRepertoireId = fetchedReps.first?.id
            } else if activeRepertoireId == nil {
                activeRepertoireId = fetchedReps.first?.id
            }

            appLogger.info("refreshWorkspace done: \(fetchedReps.count) repertoires, active=\(self.activeRepertoireId ?? "nil", privacy: .public)")
            WidgetSnapshotWriter.write(repertoires: fetchedReps, stats: fetchedStats)
        } catch {
            appLogger.warning("refreshWorkspace failed: \(error.localizedDescription, privacy: .public)")
            self.isOffline = true
            let cachedReps = offlineStore.loadSummaries()
            self.repertoires = cachedReps
            if activeRepertoireId == nil {
                activeRepertoireId = cachedReps.first?.id
            }
            WidgetSnapshotWriter.write(repertoires: cachedReps, stats: nil)
        }
    }

    public func refreshAccountOnly() async {
        guard let acc = try? await OvertureAPIClient.shared.getAccount(silent401: true) else { return }
        applyAccount(acc)
    }

    private func applyAccount(_ acc: AccountResponse) {
        self.user = acc.user
        self.entitlement = acc.entitlement
        self.providers = acc.providers
        applyAppearanceFromUser(acc.user)
    }

    private func applyAppearanceFromUser(_ user: PublicUser) {
        if let theme = user.themePref { self.themePref = theme }
        if let board = user.boardPreset { self.boardPreset = board }
        if let pieces = user.pieceStyle { self.pieceStyle = pieces }
    }

    public func signOut() async {
        await OvertureAPIClient.shared.logout()
        handleSignedOut()
        showToast("Signed out.", tone: .brass)
    }

    public func handleDeletedAccount(_ res: DeleteAccountResponse) {
        handleSignedOut()
        settingsPresented = false
        deletedBannerGuidance = res.subscriptionGuidance
        showToast("Your account has been permanently deleted.", tone: .brass)
    }

    private func handleSignedOut() {
        self.user = nil
        self.entitlement = nil
        self.providers = []
        self.repertoires = []
        self.stats = nil
        self.activeRepertoireId = nil
        self.isOffline = false
        self.pendingOfflineReviews = 0
        self.authPhase = .signedOut
        offlineStore.clearAll()
    }

    public func openSettings(tab: SettingsTab = .profile) {
        self.settingsTab = tab
        self.settingsPresented = true
    }

    public func launchPractice(
        repertoireId: String? = nil,
        chapterId: String? = nil,
        durationMinutes: SessionDurationMinutes? = nil
    ) {
        self.drillTarget = DrillTarget(
            repertoireId: repertoireId,
            chapterId: chapterId,
            durationMinutes: durationMinutes ?? user?.sessionMinutes ?? .ten
        )
        self.drillTriggerToken = UUID()
        self.activeTab = .practice
    }

    public func handleDeepLink(_ url: URL) {
        guard url.scheme?.lowercased() == "overture" else { return }
        let host = url.host?.lowercased() ?? ""
        switch host {
        case "practice":
            if authPhase == .authenticated {
                launchPractice()
            } else {
                activeTab = .practice
            }
        case "build":
            activeTab = .build
        case "repertoires":
            activeTab = .repertoires
        default:
            break
        }
    }

    public func showToast(_ text: String, tone: ToastTone = .brass) {
        toastTask?.cancel()
        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
            toast = ToastMessage(text: text, tone: tone)
        }
        toastTask = Task {
            try? await Task.sleep(for: .seconds(3.2))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.25)) {
                toast = nil
            }
        }
    }

    public func updateAppearance(
        theme: ThemePref? = nil,
        board: BoardPreset? = nil,
        pieces: PieceStyle? = nil
    ) async {
        if let theme { self.themePref = theme }
        if let board { self.boardPreset = board }
        if let pieces { self.pieceStyle = pieces }
        guard authPhase == .authenticated else { return }
        _ = try? await OvertureAPIClient.shared.updateAccount(
            themePref: theme,
            boardPreset: board,
            pieceStyle: pieces
        )
    }

    public func repertoireForSide(_ side: Side) -> RepertoireSummary? {
        let defaultName = side == .white ? "White Repertoire" : "Black Repertoire"
        return repertoires.first(where: { $0.side == side && $0.name == defaultName })
            ?? repertoires.first(where: { $0.side == side })
    }

    public func openInBuild(
        side: Side,
        repertoireId: String? = nil,
        chapterId: String? = nil
    ) {
        if let targetId = repertoireId ?? repertoireForSide(side)?.id {
            self.activeRepertoireId = targetId
        }
        self.pendingJumpChapterId = chapterId
        self.pendingJumpToken = UUID()
        self.activeTab = .build
    }

    public func addOpeningToTree(
        side: Side,
        name: String,
        pgn: String
    ) async throws -> (repertoireId: String, chapterId: String?) {
        let repId = try await ensureRepertoireId(for: side)
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanPgn = pgn.trimmingCharacters(in: .whitespacesAndNewlines)
        var chapterId: String?

        if !cleanPgn.isEmpty {
            let res = try await OvertureAPIClient.shared.importPgn(
                repertoireId: repId,
                pgn: cleanPgn,
                chapterName: cleanName.isEmpty ? "Opening" : cleanName
            )
            chapterId = res.chapter?.id
        } else if !cleanName.isEmpty {
            let created = try await OvertureAPIClient.shared.createChapter(
                repertoireId: repId,
                name: cleanName,
                entryFen: START_CANONICAL_FEN,
                entryPly: 0,
                entryMovesUci: []
            )
            chapterId = created.id
        }

        await refreshWorkspace()
        self.activeRepertoireId = repId
        return (repId, chapterId)
    }

    /// Ensures the unified repertoire exists for `side` without resetting board cursor.
    public func ensureRepertoireId(for side: Side) async throws -> String {
        if let existing = repertoireForSide(side) {
            activeRepertoireId = existing.id
            return existing.id
        }
        let defaultName = side == .white ? "White Repertoire" : "Black Repertoire"
        let created = try await OvertureAPIClient.shared.createRepertoire(name: defaultName, side: side)
        await refreshWorkspace()
        activeRepertoireId = created.repertoire.id
        return created.repertoire.id
    }
}
