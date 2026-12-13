import { describe, expect, test } from 'bun:test';
import type Stripe from 'stripe';
import {
  CREDIT_PACK_AMOUNT,
  FREE_DAILY_QUICK_ANALYSES,
  FREE_MAX_REPERTOIRES,
  FREE_MAX_TOTAL_MOVES,
  computeEffectiveEntitlement,
} from '../src/billing/entitlements';
import { applyStripeEvent } from '../src/billing/routes';
import type { DbClient, DbQueryResult } from '../src/db/client';

describe('Billing & Entitlements', () => {
  test('computes Free, Pro, expired Pro, and Admin entitlements accurately', () => {
    const now = new Date('2026-12-12T12:00:00.000Z');

    const freeEnt = computeEffectiveEntitlement({
      role: 'user',
      rows: [],
      creditsBalance: 12,
      quickUsedToday: 3,
      now,
    });
    expect(freeEnt.tier).toBe('free');
    expect(freeEnt.isPro).toBe(false);
    expect(freeEnt.creditsBalance).toBe(12);
    expect(freeEnt.limits.maxRepertoires).toBe(FREE_MAX_REPERTOIRES);
    expect(freeEnt.limits.maxTotalMoves).toBe(FREE_MAX_TOTAL_MOVES);
    expect(freeEnt.limits.dailyQuickAnalyses).toBe(FREE_DAILY_QUICK_ANALYSES);
    expect(freeEnt.quickAnalysesRemainingToday).toBe(7);

    const expiredEnt = computeEffectiveEntitlement({
      role: 'user',
      rows: [
        {
          id: 'ent-1',
          user_id: 'u-1',
          tier: 'pro',
          source: 'apple',
          status: 'active',
          current_period_end: '2026-12-10T00:00:00.000Z',
          external_customer_id: null,
          external_subscription_id: 'orig_1',
        },
      ],
      creditsBalance: 0,
      now,
    });
    expect(expiredEnt.isPro).toBe(false);
    expect(expiredEnt.tier).toBe('free');

    const proEnt = computeEffectiveEntitlement({
      role: 'user',
      rows: [
        {
          id: 'ent-2',
          user_id: 'u-1',
          tier: 'pro',
          source: 'stripe',
          status: 'active',
          current_period_end: '2027-01-12T00:00:00.000Z',
          external_customer_id: 'cus_1',
          external_subscription_id: 'sub_1',
        },
      ],
      creditsBalance: 50,
      now,
    });
    expect(proEnt.isPro).toBe(true);
    expect(proEnt.tier).toBe('pro');
    expect(proEnt.source).toBe('stripe');
    expect(proEnt.limits.maxRepertoires).toBeNull();
    expect(proEnt.quickAnalysesRemainingToday).toBeNull();

    const adminEnt = computeEffectiveEntitlement({
      role: 'admin',
      rows: [],
      creditsBalance: 0,
      now,
    });
    expect(adminEnt.isPro).toBe(true);
    expect(adminEnt.isLifetime).toBe(true);
    expect(adminEnt.status).toBe('lifetime');
    expect(adminEnt.source).toBe('admin');
  });

  test('applies Stripe checkout and subscription webhook events idempotently', async () => {
    const creditExternalIds = new Set<string>();
    const ledger: Array<{ userId: string; delta: number; externalTxId: string }> = [];
    const entitlements = new Map<
      string,
      { tier: string; status: string; customerId: string | null; subId: string | null }
    >();

    const mockDb: DbClient = {
      async query<T>(sql: string, params: readonly unknown[] = []): Promise<DbQueryResult<T>> {
        if (sql.includes('INSERT INTO credit_ledger')) {
          const [userId, delta, extId] = params as [string, number, string];
          if (!creditExternalIds.has(extId)) {
            creditExternalIds.add(extId);
            ledger.push({ userId, delta, externalTxId: extId });
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO entitlements')) {
          const [userId, customerId, subId] = params as [string, string | null, string | null];
          if (sql.includes("'pro', 'stripe', 'active'")) {
            entitlements.set(userId, {
              tier: 'pro',
              status: 'active',
              customerId,
              subId,
            });
          } else {
            const [, tier, status, , cust, sub] = params as [
              string,
              string,
              string,
              string | null,
              string | null,
              string | null,
            ];
            entitlements.set(userId, { tier, status, customerId: cust, subId: sub });
          }
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE entitlements')) {
          const [tier, status, , subId, customerId] = params as [
            string,
            string,
            string | null,
            string,
            string | null,
          ];
          for (const [uid, ent] of entitlements.entries()) {
            if (ent.subId === subId || (customerId && ent.customerId === customerId)) {
              entitlements.set(uid, { ...ent, tier, status, subId });
            }
          }
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      async transaction(fn) {
        return fn(this);
      },
      async ping() {
        return true;
      },
      async close() {},
    };

    // 1. One-time credits_50 checkout completed (twice -> idempotent)
    const creditsEvent = {
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_credits_1',
          mode: 'payment',
          customer: 'cus_123',
          subscription: null,
          client_reference_id: 'user-1',
          metadata: { userId: 'user-1', plan: 'credits_50' },
        },
      },
    } as unknown as Stripe.Event;

    await applyStripeEvent(mockDb, creditsEvent);
    await applyStripeEvent(mockDb, creditsEvent);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.delta).toBe(CREDIT_PACK_AMOUNT);

    // 2. Pro subscription checkout completed
    await applyStripeEvent(mockDb, {
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_pro_1',
          mode: 'subscription',
          customer: 'cus_123',
          subscription: 'sub_123',
          client_reference_id: 'user-1',
          metadata: { userId: 'user-1', plan: 'pro_monthly' },
        },
      },
    } as unknown as Stripe.Event);
    expect(entitlements.get('user-1')?.tier).toBe('pro');

    // 3. Subscription deleted downgrades back to free
    await applyStripeEvent(mockDb, {
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_123',
          customer: 'cus_123',
          status: 'canceled',
          metadata: {},
          items: { data: [] },
        },
      },
    } as unknown as Stripe.Event);
    expect(entitlements.get('user-1')?.tier).toBe('free');
    expect(entitlements.get('user-1')?.status).toBe('canceled');
  });
});
