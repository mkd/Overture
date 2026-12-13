import Foundation
import OvertureCore

public struct PublicUser: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var email: String
    public var displayName: String
    public var role: String
    public var preferredSessionMinutes: Int
    public var hasPassword: Bool?
    public var avatarUrl: String?
    public var themePref: ThemePref?
    public var boardPreset: BoardPreset?
    public var pieceStyle: PieceStyle?
    public var createdAt: String?

    public var effectiveTheme: ThemePref { themePref ?? .dark }
    public var effectiveBoardPreset: BoardPreset { boardPreset ?? .walnut }
    public var effectivePieceStyle: PieceStyle { pieceStyle ?? .classic }
    public var sessionMinutes: SessionDurationMinutes {
        SessionDurationMinutes(rawValue: preferredSessionMinutes) ?? .ten
    }
}

public struct EntitlementLimits: Codable, Sendable, Equatable {
    public var maxRepertoires: Int?
    public var maxTotalMoves: Int?
    public var dailyQuickAnalyses: Int?
    public var quickMaxDepth: Int
    public var deepMaxDepth: Int
    public var ultraMaxDepth: Int?
    public var deepMaxMultiPv: Int
}

public struct EffectiveEntitlement: Codable, Sendable, Equatable {
    public var tier: String
    public var isPro: Bool
    public var isLifetime: Bool
    public var source: String?
    public var status: String
    public var currentPeriodEnd: String?
    public var creditsBalance: Int
    public var limits: EntitlementLimits
    public var quickAnalysesUsedToday: Int
    public var quickAnalysesRemainingToday: Int?
}

public struct AuthSessionResponse: Codable, Sendable {
    public var accessToken: String
    public var refreshToken: String
    public var expiresIn: Int
    public var user: PublicUser
    public var entitlement: EffectiveEntitlement
}

public struct OAuthProviderLink: Codable, Sendable, Equatable {
    public var provider: String
    public var email: String?
}

public struct AccountResponse: Codable, Sendable {
    public var user: PublicUser
    public var providers: [OAuthProviderLink]
    public var entitlement: EffectiveEntitlement
    public var creditsBalance: Int
    public var limits: EntitlementLimits
}

public struct AccountPatchResponse: Codable, Sendable {
    public var user: PublicUser
    public var entitlement: EffectiveEntitlement
}

public struct ForgotPasswordResponse: Codable, Sendable {
    public var ok: Bool
    public var smtpConfigured: Bool
    public var message: String
}

public struct SubscriptionGuidanceItem: Codable, Sendable, Identifiable {
    public var source: String
    public var actionTaken: String
    public var message: String
    public var manageUrl: String?

    public var id: String { "\(source)-\(actionTaken)" }
}

public struct DeleteAccountResponse: Codable, Sendable {
    public var ok: Bool
    public var deletedUserId: String
    public var subscriptionGuidance: [SubscriptionGuidanceItem]
}

public struct HealthResponse: Codable, Sendable {
    public struct HyperionHealth: Codable, Sendable {
        public var available: Bool
        public var version: String
        public var maxWorkers: Int
        public var activeWorkers: Int
        public var busyWorkers: Int
        public var queuedJobs: Int
    }
    public struct FeatureFlags: Codable, Sendable {
        public var googleAuth: Bool
        public var stripe: Bool
        public var smtp: Bool?
        public var lichessToken: Bool?
    }
    public var ok: Bool
    public var service: String
    public var gitSha: String
    public var database: String
    public var hyperion: HyperionHealth
    public var features: FeatureFlags?
    public var timestamp: String
}

public struct RepertoireSummary: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var name: String
    public var side: Side
    public var startFen: String
    public var chapterCount: Int
    public var chapters: [ChapterItem]?
    public var moveCount: Int
    public var metrics: RepertoireMetrics
    public var createdAt: String?
    public var updatedAt: String?

    public init(
        id: String,
        name: String,
        side: Side,
        startFen: String,
        chapterCount: Int,
        chapters: [ChapterItem]? = nil,
        moveCount: Int,
        metrics: RepertoireMetrics,
        createdAt: String? = nil,
        updatedAt: String? = nil
    ) {
        self.id = id
        self.name = name
        self.side = side
        self.startFen = startFen
        self.chapterCount = chapterCount
        self.chapters = chapters
        self.moveCount = moveCount
        self.metrics = metrics
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }
}

public struct ChapterItem: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var repertoireId: String
    public var name: String
    public var entryFen: String
    public var entryMovesUci: [String]
    public var entryPly: Int
    public var entryPgn: String?
    public var sortOrder: Int?
    public var createdAt: String?
    public var updatedAt: String?

    public func toCore() -> RepertoireChapter {
        RepertoireChapter(
            id: id,
            repertoireId: repertoireId,
            name: name,
            entryFen: entryFen,
            entryMovesUci: entryMovesUci,
            entryPly: entryPly
        )
    }
}

public struct RepertoireHeader: Codable, Sendable, Equatable, Identifiable {
    public var id: String
    public var name: String
    public var side: Side
    public var startFen: String
    public var createdAt: String?
    public var updatedAt: String?
}

public struct RepertoireDetailResponse: Codable, Sendable {
    public var repertoire: RepertoireHeader
    public var chapters: [ChapterItem]
    public var moves: [RepertoireMoveEdge]
    public var cards: [SrsCardRecord]
    public var metrics: RepertoireMetrics
}

public struct CreateRepertoireResponse: Codable, Sendable {
    public var repertoire: RepertoireHeader
    public var chapters: [ChapterItem]
    public var moves: [RepertoireMoveEdge]
    public var metrics: RepertoireMetrics
}

public struct StatsRepertoireItem: Codable, Sendable, Equatable, Identifiable {
    public var repertoireId: String
    public var name: String
    public var side: Side
    public var metrics: RepertoireMetrics

    public var id: String { repertoireId }
}

public struct StatsOverviewResponse: Codable, Sendable {
    public var totals: RepertoireMetrics
    public var repertoires: [StatsRepertoireItem]
    public var reviewsToday: Int
    public var reviewsLast7Days: Int
    public var dailyStreakDays: Int
    public var lastReviewedAt: String?
}

public struct DrillSessionResponse: Codable, Sendable {
    public var durationMinutes: Int
    public var targetReps: Int
    public var totalSteps: Int
    public var sequences: [DrillSequence]
}

public struct IntervalPreviewItem: Codable, Sendable {
    public var dueAt: String
    public var scheduledDays: Double
}

public struct DrillReviewResponse: Codable, Sendable {
    public var rating: Int
    public var card: SrsCardRecord
    public var scheduledDays: Double
    public var retrievability: Double
    public var intervalPreview: [String: IntervalPreviewItem]?
    public var reviewLogId: String?
}

public struct SyncResponse: Codable, Sendable {
    public var syncedAt: String
    public var repertoires: [RepertoireHeader]
    public var chapters: [ChapterItem]
    public var moves: [RepertoireMoveEdge]
    public var cards: [SrsCardRecord]
}

public struct WdlStats: Codable, Sendable, Equatable {
    public var win: Int
    public var draw: Int
    public var loss: Int

    public var total: Int { max(1, win + draw + loss) }
    public var winPct: Double { Double(win) / Double(total) * 100.0 }
    public var drawPct: Double { Double(draw) / Double(total) * 100.0 }
    public var lossPct: Double { Double(loss) / Double(total) * 100.0 }
}

public struct EngineAnalysisLine: Codable, Sendable, Equatable, Identifiable {
    public var multipv: Int
    public var depth: Int
    public var seldepth: Int
    public var scoreWhiteCp: Int?
    public var scoreWhiteMate: Int?
    public var scoreSideCp: Int?
    public var scoreSideMate: Int?
    public var wdlWhite: WdlStats?
    public var wdlSide: WdlStats?
    public var nodes: Int
    public var nps: Int
    public var timeMs: Int
    public var pvUci: [String]
    public var pvSan: [String]

    public var id: Int { multipv }
}

public struct HyperionAnalysisResponse: Codable, Sendable, Equatable {
    public var canonicalFen: String
    public var engineVersion: String
    public var mode: String
    public var depth: Int
    public var requestedDepth: Int?
    public var cappedByTime: Bool?
    public var multipv: Int
    public var bestMoveUci: String?
    public var bestMoveSan: String?
    public var wdlWhite: WdlStats?
    public var lines: [EngineAnalysisLine]
    public var cached: Bool
    public var creditConsumed: Bool
}

public enum LichessSource: String, Codable, Sendable, CaseIterable {
    case masters
    case lichess

    public var label: String {
        self == .masters ? "Masters" : "Club"
    }
}

public struct LichessExplorerMove: Codable, Sendable, Identifiable {
    public var uci: String
    public var san: String
    public var white: Int
    public var draws: Int
    public var black: Int
    public var averageRating: Int?

    public var id: String { uci }
    public var totalGames: Int { white + draws + black }
}

public struct LichessExplorerData: Codable, Sendable {
    public struct OpeningInfo: Codable, Sendable {
        public var eco: String
        public var name: String
    }
    public var white: Int
    public var draws: Int
    public var black: Int
    public var opening: OpeningInfo?
    public var moves: [LichessExplorerMove]
}

public struct LichessExplorerResponse: Codable, Sendable {
    public var source: String
    public var canonicalFen: String
    public var cached: Bool
    public var data: LichessExplorerData
}

public struct BillingPricing: Codable, Sendable {
    public var currency: String
    public var proMonthlyEur: Double
    public var proYearlyEur: Double
    public var creditsPackEur: Double
    public var creditsPackAmount: Int
}

public struct AppleProductIdsDTO: Codable, Sendable {
    public var PRO_MONTHLY: String
    public var PRO_YEARLY: String
    public var CREDITS_50: String
}

public struct CreditLedgerItem: Codable, Sendable, Identifiable {
    public var id: String
    public var delta: Int
    public var reason: String
    public var createdAt: String?
}

public struct BillingStatusResponse: Codable, Sendable {
    public var entitlement: EffectiveEntitlement
    public var pricing: BillingPricing
    public var appleProductIds: AppleProductIdsDTO?
    public var stripeConfigured: Bool
    public var recentCredits: [CreditLedgerItem]
}

public struct AppleVerifyResponse: Codable, Sendable {
    public var ok: Bool
    public var processedCount: Int
    public var creditsGranted: Int
    public var entitlement: EffectiveEntitlement
}
