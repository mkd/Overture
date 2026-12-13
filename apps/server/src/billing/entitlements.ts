import { toIso } from '../context';
import type { DbQueryable } from '../db/client';

export const FREE_MAX_REPERTOIRES = 2;
export const FREE_MAX_TOTAL_MOVES = 300;
export const FREE_DAILY_QUICK_ANALYSES = 10;
export const CREDIT_PACK_AMOUNT = 50;

export const APPLE_PRODUCT_IDS = {
  PRO_MONTHLY: 'com.cmcgrowth.overture.pro.monthly',
  PRO_YEARLY: 'com.cmcgrowth.overture.pro.yearly',
  CREDITS_50: 'com.cmcgrowth.overture.credits.50',
} as const;

export const PRICING = {
  currency: 'EUR',
  proMonthlyEur: 1.99,
  proYearlyEur: 19.99,
  creditsPackEur: 0.99,
  creditsPackAmount: CREDIT_PACK_AMOUNT,
} as const;

export interface EntitlementRow {
  id: string;
  user_id: string;
  tier: 'free' | 'pro';
  source: 'stripe' | 'apple' | 'admin';
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired';
  current_period_end: Date | string | null;
  external_customer_id: string | null;
  external_subscription_id: string | null;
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
    ultraMaxDepth: number;
    deepMaxMultiPv: number;
  };
  quickAnalysesUsedToday: number;
  quickAnalysesRemainingToday: number | null;
  activeSubscriptions: Array<{
    source: 'stripe' | 'apple' | 'admin';
    status: string;
    currentPeriodEnd: string | null;
    externalSubscriptionId: string | null;
  }>;
}

function isRowGrantingPro(row: EntitlementRow, nowMs: number): boolean {
  if (row.tier !== 'pro') return false;
  const activeStatus =
    row.status === 'active' || row.status === 'trialing' || row.status === 'canceled';
  if (!activeStatus) return false;
  if (!row.current_period_end) {
    return row.status === 'active' || row.status === 'trialing';
  }
  const endMs = new Date(row.current_period_end).getTime();
  return Number.isFinite(endMs) && endMs > nowMs;
}

export function computeEffectiveEntitlement(params: {
  role: 'user' | 'admin';
  rows: EntitlementRow[];
  creditsBalance: number;
  quickUsedToday?: number;
  now?: Date;
}): EffectiveEntitlement {
  const nowMs = (params.now ?? new Date()).getTime();
  const quickUsedToday = Math.max(0, params.quickUsedToday ?? 0);
  const creditsBalance = Math.max(0, params.creditsBalance);

  const activeRows = params.rows.filter(row => isRowGrantingPro(row, nowMs));
  const primaryRow = activeRows[0] ?? null;
  const isLifetime = params.role === 'admin';
  const isPro = isLifetime || activeRows.length > 0;

  return {
    tier: isPro ? 'pro' : 'free',
    isPro,
    isLifetime,
    source: isLifetime ? 'admin' : (primaryRow?.source ?? null),
    status: isLifetime ? 'lifetime' : (primaryRow?.status ?? 'free'),
    currentPeriodEnd: toIso(primaryRow?.current_period_end ?? null),
    creditsBalance,
    limits: {
      maxRepertoires: isPro ? null : FREE_MAX_REPERTOIRES,
      maxTotalMoves: isPro ? null : FREE_MAX_TOTAL_MOVES,
      dailyQuickAnalyses: isPro ? null : FREE_DAILY_QUICK_ANALYSES,
      quickMaxDepth: 20,
      deepMaxDepth: 40,
      ultraMaxDepth: 48,
      deepMaxMultiPv: 3,
    },
    quickAnalysesUsedToday: quickUsedToday,
    quickAnalysesRemainingToday: isPro
      ? null
      : Math.max(0, FREE_DAILY_QUICK_ANALYSES - quickUsedToday),
    activeSubscriptions: activeRows.map(row => ({
      source: row.source,
      status: row.status,
      currentPeriodEnd: toIso(row.current_period_end),
      externalSubscriptionId: row.external_subscription_id,
    })),
  };
}

export async function getUserEntitlement(
  db: DbQueryable,
  user: { id: string; role: 'user' | 'admin' },
  now = new Date()
): Promise<EffectiveEntitlement> {
  const todayUtc = now.toISOString().slice(0, 10);

  const [entRes, creditRes, usageRes] = await Promise.all([
    db.query<EntitlementRow>(
      `SELECT id, user_id, tier, source, status, current_period_end,
              external_customer_id, external_subscription_id
       FROM entitlements
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [user.id]
    ),
    db.query<{ balance: string | number }>(
      `SELECT COALESCE(SUM(delta), 0)::int AS balance
       FROM credit_ledger
       WHERE user_id = $1`,
      [user.id]
    ),
    db.query<{ quick_uncached_count: number }>(
      `SELECT quick_uncached_count
       FROM daily_analysis_usage
       WHERE user_id = $1 AND usage_date = $2::date`,
      [user.id, todayUtc]
    ),
  ]);

  const creditsBalance = Number(creditRes.rows[0]?.balance ?? 0);
  const quickUsedToday = Number(usageRes.rows[0]?.quick_uncached_count ?? 0);

  return computeEffectiveEntitlement({
    role: user.role,
    rows: entRes.rows,
    creditsBalance,
    quickUsedToday,
    now,
  });
}
