import { Hono } from 'hono';
import Stripe from 'stripe';
import { z } from 'zod';
import { requireAuth, type AuthEnv } from '../auth/middleware';
import { HttpError, toIso, type ServerContext } from '../context';
import type { DbClient } from '../db/client';
import {
  verifyAppleNotificationPayload,
  verifyAppleStoreKitJws,
  type VerifiedAppleTransaction,
} from './apple-jws';
import {
  APPLE_PRODUCT_IDS,
  CREDIT_PACK_AMOUNT,
  PRICING,
  getUserEntitlement,
} from './entitlements';

const stripeCheckoutSchema = z.object({
  plan: z.enum(['pro_monthly', 'pro_yearly', 'credits_50']),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
});

const appleVerifySchema = z.object({
  transaction: z.string().min(20).optional(),
  transactions: z.array(z.string().min(20)).optional(),
});

const appleNotificationSchema = z.object({
  signedPayload: z.string().min(20),
});

function mapStripeSubscriptionStatus(
  status: Stripe.Subscription.Status
): 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired' {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'canceled':
      return 'canceled';
    default:
      return 'expired';
  }
}

function extractStripePeriodEndIso(sub: Stripe.Subscription): string | null {
  const shaped = sub as unknown as {
    current_period_end?: number;
    items?: { data?: Array<{ current_period_end?: number }> };
  };
  const direct = shaped.current_period_end;
  const itemEnd = shaped.items?.data?.[0]?.current_period_end;
  const epochSeconds = typeof direct === 'number' ? direct : itemEnd;
  if (typeof epochSeconds === 'number' && Number.isFinite(epochSeconds)) {
    return new Date(epochSeconds * 1000).toISOString();
  }
  return null;
}

export async function applyStripeEvent(db: DbClient, event: Stripe.Event): Promise<void> {
  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;
    const userId = session.metadata?.userId || session.client_reference_id;
    if (!userId) return;

    const customerId = typeof session.customer === 'string' ? session.customer : null;
    const subscriptionId =
      typeof session.subscription === 'string' ? session.subscription : null;
    const plan = session.metadata?.plan;

    if (plan === 'credits_50' || session.mode === 'payment') {
      await db.query(
        `INSERT INTO credit_ledger (user_id, delta, reason, external_tx_id)
         VALUES ($1, $2, 'stripe_credits_50', $3)
         ON CONFLICT (external_tx_id) DO NOTHING`,
        [userId, CREDIT_PACK_AMOUNT, `stripe:checkout:${session.id}`]
      );
      return;
    }

    await db.query(
      `INSERT INTO entitlements (
         user_id, tier, source, status, current_period_end,
         external_customer_id, external_subscription_id
       )
       VALUES ($1, 'pro', 'stripe', 'active', NULL, $2, $3)
       ON CONFLICT (user_id, source) DO UPDATE
         SET tier = 'pro',
             status = 'active',
             external_customer_id = COALESCE(EXCLUDED.external_customer_id, entitlements.external_customer_id),
             external_subscription_id = COALESCE(EXCLUDED.external_subscription_id, entitlements.external_subscription_id),
             updated_at = NOW()`,
      [userId, customerId, subscriptionId]
    );
    return;
  }

  if (
    event.type === 'customer.subscription.created' ||
    event.type === 'customer.subscription.updated' ||
    event.type === 'customer.subscription.deleted'
  ) {
    const sub = event.data.object as Stripe.Subscription;
    const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null;
    const periodEndIso = extractStripePeriodEndIso(sub);
    const mappedStatus =
      event.type === 'customer.subscription.deleted'
        ? 'canceled'
        : mapStripeSubscriptionStatus(sub.status);
    const grantsPro =
      event.type !== 'customer.subscription.deleted' &&
      (mappedStatus === 'active' || mappedStatus === 'trialing');
    const tier: 'pro' | 'free' = grantsPro ? 'pro' : 'free';
    const metadataUserId = sub.metadata?.userId;

    if (metadataUserId) {
      await db.query(
        `INSERT INTO entitlements (
           user_id, tier, source, status, current_period_end,
           external_customer_id, external_subscription_id
         )
         VALUES ($1, $2, 'stripe', $3, $4::timestamptz, $5, $6)
         ON CONFLICT (user_id, source) DO UPDATE
           SET tier = EXCLUDED.tier,
               status = EXCLUDED.status,
               current_period_end = EXCLUDED.current_period_end,
               external_customer_id = COALESCE(EXCLUDED.external_customer_id, entitlements.external_customer_id),
               external_subscription_id = EXCLUDED.external_subscription_id,
               updated_at = NOW()`,
        [metadataUserId, tier, mappedStatus, periodEndIso, customerId, sub.id]
      );
      return;
    }

    await db.query(
      `UPDATE entitlements
       SET tier = $1,
           status = $2,
           current_period_end = $3::timestamptz,
           external_subscription_id = $4,
           updated_at = NOW()
       WHERE source = 'stripe'
         AND (external_subscription_id = $4 OR ($5::text IS NOT NULL AND external_customer_id = $5))`,
      [tier, mappedStatus, periodEndIso, sub.id, customerId]
    );
    return;
  }

  if (event.type === 'invoice.payment_failed') {
    const invoice = event.data.object as Stripe.Invoice;
    const customerId =
      typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id ?? null;
    if (!customerId) return;

    await db.query(
      `UPDATE entitlements
       SET tier = 'free',
           status = 'past_due',
           updated_at = NOW()
       WHERE source = 'stripe' AND external_customer_id = $1`,
      [customerId]
    );
  }
}

export function createBillingRoutes(ctx: ServerContext): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  const getStripeClient = (): Stripe => {
    if (!ctx.config.stripeSecretKey) {
      throw new HttpError(503, 'Stripe billing is not configured on this server.', 'STRIPE_UNCONFIGURED');
    }
    return new Stripe(ctx.config.stripeSecretKey);
  };

  app.get('/api/v1/billing/status', requireAuth(ctx), async c => {
    const user = c.get('user');
    const [entitlement, ledgerRes] = await Promise.all([
      getUserEntitlement(ctx.db, user),
      ctx.db.query<{
        id: string;
        delta: number;
        reason: string;
        created_at: Date | string;
      }>(
        `SELECT id, delta, reason, created_at
         FROM credit_ledger
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 20`,
        [user.id]
      ),
    ]);

    return c.json({
      entitlement,
      pricing: PRICING,
      appleProductIds: APPLE_PRODUCT_IDS,
      stripeConfigured: Boolean(ctx.config.stripeSecretKey),
      recentCredits: ledgerRes.rows.map(row => ({
        id: row.id,
        delta: row.delta,
        reason: row.reason,
        createdAt: toIso(row.created_at),
      })),
    });
  });

  app.post('/api/v1/billing/stripe/checkout', requireAuth(ctx), async c => {
    const user = c.get('user');
    const body = stripeCheckoutSchema.parse(await c.req.json());
    const stripe = getStripeClient();

    const priceByPlan: Record<typeof body.plan, string> = {
      pro_monthly: ctx.config.stripePriceProMonthly,
      pro_yearly: ctx.config.stripePriceProYearly,
      credits_50: ctx.config.stripePriceCredits50,
    };

    const configuredPriceId = priceByPlan[body.plan];
    const isCredits = body.plan === 'credits_50';

    const existingEnt = await ctx.db.query<{ external_customer_id: string | null }>(
      `SELECT external_customer_id
       FROM entitlements
       WHERE user_id = $1 AND source = 'stripe'`,
      [user.id]
    );
    const customerId = existingEnt.rows[0]?.external_customer_id ?? undefined;

    const lineItem: Stripe.Checkout.SessionCreateParams.LineItem = configuredPriceId
      ? { price: configuredPriceId, quantity: 1 }
      : isCredits
        ? {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: 99,
              product_data: { name: 'Overture 50 Deep Analysis Credits' },
            },
          }
        : {
            quantity: 1,
            price_data: {
              currency: 'eur',
              unit_amount: body.plan === 'pro_yearly' ? 1999 : 199,
              recurring: { interval: body.plan === 'pro_yearly' ? 'year' : 'month' },
              product_data: { name: 'Overture Pro' },
            },
          };

    const successUrl =
      body.successUrl || `${ctx.config.publicUrl}/?billing=success&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = body.cancelUrl || `${ctx.config.publicUrl}/?billing=canceled`;

    const session = await stripe.checkout.sessions.create({
      mode: isCredits ? 'payment' : 'subscription',
      customer: customerId,
      customer_email: customerId ? undefined : user.email,
      client_reference_id: user.id,
      metadata: {
        userId: user.id,
        plan: body.plan,
      },
      subscription_data: isCredits
        ? undefined
        : {
            metadata: {
              userId: user.id,
              plan: body.plan,
            },
          },
      line_items: [lineItem],
      success_url: successUrl,
      cancel_url: cancelUrl,
    });

    return c.json({
      sessionId: session.id,
      url: session.url,
    });
  });

  app.post('/api/v1/billing/stripe/portal', requireAuth(ctx), async c => {
    const user = c.get('user');
    const stripe = getStripeClient();

    const entRes = await ctx.db.query<{ external_customer_id: string | null }>(
      `SELECT external_customer_id
       FROM entitlements
       WHERE user_id = $1 AND source = 'stripe'`,
      [user.id]
    );
    const customerId = entRes.rows[0]?.external_customer_id;
    if (!customerId) {
      throw new HttpError(404, 'No Stripe customer record found for this account.', 'NO_STRIPE_CUSTOMER');
    }

    const portal = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${ctx.config.publicUrl}/`,
    });

    return c.json({ url: portal.url });
  });

  app.post('/api/v1/billing/stripe/webhook', async c => {
    const stripe = getStripeClient();
    if (!ctx.config.stripeWebhookSecret) {
      throw new HttpError(
        503,
        'Stripe webhook secret is not configured on this server.',
        'STRIPE_WEBHOOK_UNCONFIGURED'
      );
    }

    const signature = c.req.header('stripe-signature');
    if (!signature) {
      throw new HttpError(400, 'Missing stripe-signature header.', 'MISSING_SIGNATURE');
    }

    const rawBody = await c.req.text();
    let event: Stripe.Event;
    try {
      event = await stripe.webhooks.constructEventAsync(
        rawBody,
        signature,
        ctx.config.stripeWebhookSecret
      );
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error ? err.message : 'Invalid Stripe webhook signature.',
        'INVALID_STRIPE_SIGNATURE'
      );
    }

    await applyStripeEvent(ctx.db, event);
    return c.json({ received: true });
  });

  app.post('/api/v1/billing/apple/verify', requireAuth(ctx), async c => {
    const user = c.get('user');
    const body = appleVerifySchema.parse(await c.req.json());
    const rawTransactions = [
      ...(body.transaction ? [body.transaction] : []),
      ...(body.transactions ?? []),
    ];

    if (rawTransactions.length === 0) {
      throw new HttpError(400, 'At least one StoreKit 2 signed transaction is required.', 'MISSING_TRANSACTIONS');
    }

    const verified: VerifiedAppleTransaction[] = [];
    for (const jws of rawTransactions) {
      try {
        verified.push(
          verifyAppleStoreKitJws(jws, {
            expectedBundleId: ctx.config.appleBundleId,
          })
        );
      } catch (err) {
        if (rawTransactions.length === 1) {
          throw new HttpError(
            400,
            err instanceof Error ? err.message : 'Invalid Apple StoreKit transaction.',
            'INVALID_APPLE_TRANSACTION'
          );
        }
      }
    }

    let creditsGranted = 0;
    let bestProTx: (typeof verified)[number] | null = null;

    await ctx.db.transaction(async tx => {
      for (const item of verified) {
        if (item.productId === APPLE_PRODUCT_IDS.CREDITS_50) {
          const ins = await tx.query<{ id: string }>(
            `INSERT INTO credit_ledger (user_id, delta, reason, external_tx_id)
             VALUES ($1, $2, 'apple_credits_50', $3)
             ON CONFLICT (external_tx_id) DO NOTHING
             RETURNING id`,
            [user.id, CREDIT_PACK_AMOUNT, `apple:${item.transactionId}`]
          );
          if (ins.rows[0]) {
            creditsGranted += CREDIT_PACK_AMOUNT;
          }
        } else {
          if (
            !bestProTx ||
            (item.expiresDate ?? Number.MAX_SAFE_INTEGER) >
              (bestProTx.expiresDate ?? Number.MAX_SAFE_INTEGER)
          ) {
            bestProTx = item;
          }
        }
      }

      if (bestProTx) {
        const periodEndIso = bestProTx.expiresDate
          ? new Date(bestProTx.expiresDate).toISOString()
          : null;
        const isExpired = bestProTx.expiresDate !== null && bestProTx.expiresDate <= Date.now();
        await tx.query(
          `INSERT INTO entitlements (
             user_id, tier, source, status, current_period_end, external_subscription_id
           )
           VALUES ($1, $2, 'apple', $3, $4::timestamptz, $5)
           ON CONFLICT (user_id, source) DO UPDATE
             SET tier = EXCLUDED.tier,
                 status = EXCLUDED.status,
                 current_period_end = EXCLUDED.current_period_end,
                 external_subscription_id = COALESCE(EXCLUDED.external_subscription_id, entitlements.external_subscription_id),
                 updated_at = NOW()`,
          [
            user.id,
            isExpired ? 'free' : 'pro',
            isExpired ? 'expired' : 'active',
            periodEndIso,
            bestProTx.originalTransactionId,
          ]
        );
      }
    });

    const entitlement = await getUserEntitlement(ctx.db, user);
    return c.json({
      ok: true,
      processedCount: verified.length,
      creditsGranted,
      entitlement,
    });
  });

  app.post('/api/v1/billing/apple/notifications', async c => {
    const body = appleNotificationSchema.parse(await c.req.json());

    let notification;
    try {
      notification = verifyAppleNotificationPayload(body.signedPayload, {
        expectedBundleId: ctx.config.appleBundleId,
      });
    } catch (err) {
      throw new HttpError(
        400,
        err instanceof Error ? err.message : 'Invalid Apple notification payload.',
        'INVALID_APPLE_NOTIFICATION'
      );
    }

    const txInfo = notification.transaction;
    if (!txInfo) {
      return c.json({ ok: true, ignored: true });
    }

    if (txInfo.productId === APPLE_PRODUCT_IDS.CREDITS_50) {
      if (notification.notificationType === 'REFUND' || notification.notificationType === 'REVOKE') {
        const origCredit = await ctx.db.query<{ user_id: string }>(
          `SELECT user_id FROM credit_ledger WHERE external_tx_id = $1`,
          [`apple:${txInfo.transactionId}`]
        );
        const ownerId = origCredit.rows[0]?.user_id;
        if (ownerId) {
          await ctx.db.query(
            `INSERT INTO credit_ledger (user_id, delta, reason, external_tx_id)
             VALUES ($1, $2, 'apple_credits_refund', $3)
             ON CONFLICT (external_tx_id) DO NOTHING`,
            [ownerId, -CREDIT_PACK_AMOUNT, `apple:refund:${txInfo.transactionId}`]
          );
        }
      }
      return c.json({ ok: true });
    }

    const periodEndIso = txInfo.expiresDate ? new Date(txInfo.expiresDate).toISOString() : null;
    let tier: 'pro' | 'free' = 'pro';
    let status: 'active' | 'past_due' | 'canceled' | 'expired' = 'active';

    switch (notification.notificationType) {
      case 'EXPIRED':
      case 'GRACE_PERIOD_EXPIRED':
        tier = 'free';
        status = 'expired';
        break;
      case 'DID_FAIL_TO_RENEW':
        tier = 'free';
        status = 'past_due';
        break;
      case 'REVOKE':
      case 'REFUND':
        tier = 'free';
        status = 'canceled';
        break;
      default:
        tier = txInfo.expiresDate !== null && txInfo.expiresDate <= Date.now() ? 'free' : 'pro';
        status = tier === 'pro' ? 'active' : 'expired';
        break;
    }

    await ctx.db.query(
      `UPDATE entitlements
       SET tier = $1,
           status = $2,
           current_period_end = $3::timestamptz,
           updated_at = NOW()
       WHERE source = 'apple' AND external_subscription_id = $4`,
      [tier, status, periodEndIso, txInfo.originalTransactionId]
    );

    return c.json({ ok: true });
  });

  return app;
}
