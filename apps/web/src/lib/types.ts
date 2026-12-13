import type {
  ArrowColor,
  BoardArrow,
  CanonicalFen,
  DrillSequence,
  RepertoireChapter,
  RepertoireMetrics,
  RepertoireMoveEdge,
  SessionDurationMinutes,
  Side,
  SrsCardRecord,
  SrsRating,
} from '@overture/core';

export type ThemePref =
  | 'dark'
  | 'midnight'
  | 'forest'
  | 'espresso'
  | 'light'
  | 'nordic'
  | 'system';
export type ThemeMode = ThemePref;
export type BoardPreset =
  | 'walnut'
  | 'slate'
  | 'olive'
  | 'tournament'
  | 'midnight'
  | 'mahogany'
  | 'marble';
export type PieceStyle = 'classic' | 'neo' | 'merida' | 'mono';
export type AppView = 'home' | 'studio' | 'drill';

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin';
  preferredSessionMinutes: SessionDurationMinutes;
  hasPassword: boolean;
  avatarUrl: string | null;
  themePref: ThemePref;
  boardPreset: BoardPreset;
  pieceStyle: PieceStyle;
  createdAt: string;
}

export interface EffectiveEntitlement {
  tier: 'free' | 'pro';
  isPro: boolean;
  isLifetime: boolean;
  source: 'stripe' | 'apple' | 'admin' | null;
  status: string;
  currentPeriodEnd: string | null;
  creditsBalance: number;
  limits: {
    maxRepertoires: number | null;
    maxTotalMoves: number | null;
    dailyQuickAnalyses: number | null;
    quickMaxDepth: number;
    deepMaxDepth: number;
    ultraMaxDepth?: number;
    deepMaxMultiPv: number;
  };
  quickAnalysesUsedToday: number;
  quickAnalysesRemainingToday: number | null;
}

export interface HealthResponse {
  ok: boolean;
  service: string;
  gitSha: string;
  database: 'ok' | 'error';
  hyperion: {
    available: boolean;
    version: string;
    maxWorkers: number;
    activeWorkers: number;
    busyWorkers: number;
    queuedJobs: number;
  };
  features?: {
    googleAuth: boolean;
    stripe: boolean;
    smtp?: boolean;
  };
  timestamp: string;
}

export interface AuthSessionResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: PublicUser;
  entitlement: EffectiveEntitlement;
}

export interface AccountResponse {
  user: PublicUser;
  providers: Array<{ provider: 'apple' | 'google'; email: string | null }>;
  entitlement: EffectiveEntitlement;
  creditsBalance: number;
  limits: EffectiveEntitlement['limits'];
}

export interface RepertoireSummary {
  id: string;
  name: string;
  side: Side;
  startFen: CanonicalFen;
  chapterCount: number;
  chapters?: ChapterItem[];
  moveCount: number;
  metrics: RepertoireMetrics;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ChapterItem extends RepertoireChapter {
  entryPgn: string;
  sortOrder: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface RepertoireDetailResponse {
  repertoire: {
    id: string;
    name: string;
    side: Side;
    startFen: CanonicalFen;
    createdAt: string | null;
    updatedAt: string | null;
  };
  chapters: ChapterItem[];
  moves: RepertoireMoveEdge[];
  cards: SrsCardRecord[];
  metrics: RepertoireMetrics;
}

export interface StatsOverviewResponse {
  totals: RepertoireMetrics;
  repertoires: Array<{
    repertoireId: string;
    name: string;
    side: Side;
    metrics: RepertoireMetrics;
  }>;
  reviewsToday: number;
  reviewsLast7Days: number;
  dailyStreakDays: number;
  lastReviewedAt: string | null;
}

export interface DrillSessionResponse {
  durationMinutes: SessionDurationMinutes;
  targetReps: number;
  totalSteps: number;
  sequences: DrillSequence[];
}

export interface DrillReviewResponse {
  rating: SrsRating;
  card: SrsCardRecord;
  scheduledDays: number;
  retrievability: number;
  intervalPreview: Record<SrsRating, { dueAt: string; scheduledDays: number }>;
  reviewLogId: string | null;
}

export interface WdlStats {
  win: number;
  draw: number;
  loss: number;
}

export interface EngineAnalysisLine {
  multipv: number;
  depth: number;
  seldepth: number;
  scoreWhiteCp: number | null;
  scoreWhiteMate: number | null;
  scoreSideCp: number | null;
  scoreSideMate: number | null;
  wdlWhite: WdlStats | null;
  wdlSide: WdlStats | null;
  nodes: number;
  nps: number;
  timeMs: number;
  pvUci: string[];
  pvSan: string[];
}

export interface HyperionAnalysisResponse {
  canonicalFen: string;
  engineVersion: string;
  mode: 'quick' | 'deep' | 'ultra';
  depth: number;
  requestedDepth?: number;
  cappedByTime?: boolean;
  multipv: number;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  wdlWhite: WdlStats | null;
  lines: EngineAnalysisLine[];
  cached: boolean;
  creditConsumed: boolean;
}

export interface LichessExplorerMove {
  uci: string;
  san: string;
  white: number;
  draws: number;
  black: number;
  averageRating?: number;
}

export interface LichessExplorerResponse {
  source: 'masters' | 'lichess';
  canonicalFen: string;
  cached: boolean;
  data: {
    white: number;
    draws: number;
    black: number;
    opening?: { eco: string; name: string } | null;
    moves: LichessExplorerMove[];
    topGames?: Array<{
      id: string;
      winner?: 'white' | 'black' | null;
      year?: number;
      white?: { name: string; rating: number };
      black?: { name: string; rating: number };
    }>;
  };
}

export interface BillingStatusResponse {
  entitlement: EffectiveEntitlement;
  pricing: {
    currency: string;
    proMonthlyEur: number;
    proYearlyEur: number;
    creditsPackEur: number;
    creditsPackAmount: number;
  };
  stripeConfigured: boolean;
  recentCredits: Array<{
    id: string;
    delta: number;
    reason: string;
    createdAt: string | null;
  }>;
}

export interface DeleteAccountResponse {
  ok: boolean;
  deletedUserId: string;
  subscriptionGuidance: Array<{
    source: 'stripe' | 'apple' | 'admin';
    actionTaken: string;
    message: string;
    manageUrl?: string;
  }>;
}

export interface BoardOverlayArrow extends Omit<BoardArrow, 'color'> {
  color?: ArrowColor | 'brass-muted' | 'engine';
}
