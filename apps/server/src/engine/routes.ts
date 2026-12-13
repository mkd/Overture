import { toCanonicalFen } from '@overture/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AuthEnv } from '../auth/middleware';
import { FREE_DAILY_QUICK_ANALYSES, getUserEntitlement } from '../billing/entitlements';
import {
  HttpError,
  parseJsonField,
  type EngineAnalysisLine,
  type EngineAnalysisResult,
  type ServerContext,
  type WdlStats,
} from '../context';

const analysisRequestSchema = z.object({
  fen: z.string().trim().min(10).max(200),
  mode: z.enum(['quick', 'deep', 'ultra']).optional(),
  depth: z.number().int().min(1).max(48).optional(),
  multipv: z.number().int().min(1).max(5).optional(),
});

interface CachedAnalysisRow {
  canonical_fen: string;
  depth: number;
  multipv: number;
  engine_version: string;
  lines_json: EngineAnalysisLine[] | string;
  wdl_json: WdlStats | null | string;
}

export interface AnalysisResponsePayload {
  canonicalFen: string;
  engineVersion: string;
  mode: 'quick' | 'deep' | 'ultra';
  depth: number;
  requestedDepth: number;
  cappedByTime: boolean;
  multipv: number;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  wdlWhite: WdlStats | null;
  lines: EngineAnalysisLine[];
  cached: boolean;
  creditConsumed: boolean;
}

function clampAnalysisRequest(input: z.infer<typeof analysisRequestSchema>): {
  canonicalFen: string;
  mode: 'quick' | 'deep' | 'ultra';
  depth: number;
  multipv: number;
} {
  let canonicalFen: string;
  try {
    canonicalFen = toCanonicalFen(input.fen);
  } catch {
    throw new HttpError(400, 'Invalid FEN string.', 'INVALID_FEN');
  }

  let mode = input.mode;
  if (!mode) {
    if (input.depth !== undefined) {
      if (input.depth <= 20) mode = 'quick';
      else if (input.depth <= 40) mode = 'deep';
      else mode = 'ultra';
    } else {
      mode = 'quick';
    }
  }

  if (mode === 'quick') {
    return {
      canonicalFen,
      mode: 'quick',
      depth: Math.max(8, Math.min(20, input.depth ?? 20)),
      multipv: Math.max(1, Math.min(3, input.multipv ?? 1)),
    };
  }

  if (mode === 'deep') {
    return {
      canonicalFen,
      mode: 'deep',
      depth: Math.max(21, Math.min(40, input.depth ?? 22)),
      multipv: Math.max(1, Math.min(3, input.multipv ?? 3)),
    };
  }

  return {
    canonicalFen,
    mode: 'ultra',
    depth: Math.max(41, Math.min(48, input.depth ?? 44)),
    multipv: Math.max(1, Math.min(3, input.multipv ?? 3)),
  };
}

export function createAnalysisRoutes(ctx: ServerContext): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  async function handleHyperionAnalysis(
    user: { id: string; role: 'user' | 'admin' },
    rawInput: unknown,
    streamHooks?: {
      onProgress?: (partial: AnalysisResponsePayload) => void;
      signal?: AbortSignal;
    }
  ): Promise<AnalysisResponsePayload> {
    const parsed = analysisRequestSchema.parse(rawInput);
    const req = clampAnalysisRequest(parsed);
    const engineVersion = ctx.hyperion.getStatus().version;
    const expectedEngineVersion =
      engineVersion && !['unavailable', 'missing', 'error', 'unresponsive'].includes(engineVersion)
        ? engineVersion
        : 'Hyperion 1.4';

    const entitlement = await getUserEntitlement(ctx.db, user);
    const effectiveMultiPv = entitlement.isPro ? req.multipv : 1;

    // 1. Cache-first lookup: cached positions are always free and instant
    const cacheRes = await ctx.db.query<CachedAnalysisRow>(
      `SELECT canonical_fen, depth, multipv, engine_version, lines_json, wdl_json
       FROM analysis_cache
       WHERE canonical_fen = $1
         AND engine_version = $2
         AND depth >= $3
         AND multipv >= $4
       ORDER BY depth ASC, multipv ASC
       LIMIT 1`,
      [req.canonicalFen, expectedEngineVersion, req.depth, effectiveMultiPv]
    );

    const cached = cacheRes.rows[0];
    if (cached) {
      const allLines = parseJsonField<EngineAnalysisLine[]>(cached.lines_json, []);
      const lines = allLines.slice(0, effectiveMultiPv);
      const primary = lines[0] ?? null;

      return {
        canonicalFen: cached.canonical_fen,
        engineVersion: cached.engine_version,
        mode: req.mode,
        depth: cached.depth,
        requestedDepth: req.depth,
        cappedByTime: false,
        multipv: lines.length || effectiveMultiPv,
        bestMoveUci: primary?.pvUci[0] ?? null,
        bestMoveSan: primary?.pvSan[0] ?? null,
        wdlWhite: primary?.wdlWhite ?? parseJsonField<WdlStats | null>(cached.wdl_json, null),
        lines,
        cached: true,
        creditConsumed: false,
      };
    }

    // 2. Entitlement & Microtransaction enforcement for uncached analysis
    let consumedQuickQuotaDate: string | null = null;
    let consumedCreditReason: string | null = null;

    if (req.mode === 'quick') {
      if (!entitlement.isPro) {
        const todayUtc = new Date().toISOString().slice(0, 10);
        const usageRes = await ctx.db.query<{ quick_uncached_count: number }>(
          `INSERT INTO daily_analysis_usage (user_id, usage_date, quick_uncached_count)
           VALUES ($1, $2::date, 1)
           ON CONFLICT (user_id, usage_date) DO UPDATE
             SET quick_uncached_count = daily_analysis_usage.quick_uncached_count + 1
             WHERE daily_analysis_usage.quick_uncached_count < $3
           RETURNING quick_uncached_count`,
          [user.id, todayUtc, FREE_DAILY_QUICK_ANALYSES]
        );
        if (!usageRes.rows[0]) {
          throw new HttpError(
            402,
            `Daily quick analysis limit reached (${FREE_DAILY_QUICK_ANALYSES}/day on Free tier). Upgrade to Overture Pro or revisit cached positions for free.`,
            'DAILY_QUICK_LIMIT_REACHED',
            { limit: FREE_DAILY_QUICK_ANALYSES }
          );
        }
        consumedQuickQuotaDate = todayUtc;
      }
    } else if (req.mode === 'deep') {
      if (!entitlement.isPro) {
        await ctx.db.transaction(async tx => {
          await tx.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [user.id]);
          const balRes = await tx.query<{ balance: number }>(
            `SELECT COALESCE(SUM(delta), 0)::int AS balance
             FROM credit_ledger
             WHERE user_id = $1`,
            [user.id]
          );
          const balance = Number(balRes.rows[0]?.balance ?? 0);
          if (balance < 1) {
            throw new HttpError(
              402,
              'Depth above 20 requires Overture Pro or Analysis Credits.',
              'DEEP_ANALYSIS_REQUIRES_PRO_OR_CREDITS',
              { creditsBalance: balance }
            );
          }
          await tx.query(
            `INSERT INTO credit_ledger (user_id, delta, reason)
             VALUES ($1, -1, 'hyperion_deep_analysis')`,
            [user.id]
          );
        });
        consumedCreditReason = 'hyperion_deep_refund';
      }
    } else {
      // Ultra-deep (> 40): unlimited for Lifetime Pro, 1 credit for paid Pro & Free
      if (!entitlement.isLifetime) {
        await ctx.db.transaction(async tx => {
          await tx.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [user.id]);
          const balRes = await tx.query<{ balance: number }>(
            `SELECT COALESCE(SUM(delta), 0)::int AS balance
             FROM credit_ledger
             WHERE user_id = $1`,
            [user.id]
          );
          const balance = Number(balRes.rows[0]?.balance ?? 0);
          if (balance < 1) {
            throw new HttpError(
              402,
              'Ultra-deep analysis above depth 40 uses 1 Analysis Credit (€0.99 for 50 credits).',
              'ULTRA_DEEP_REQUIRES_CREDITS',
              { creditsBalance: balance }
            );
          }
          await tx.query(
            `INSERT INTO credit_ledger (user_id, delta, reason)
             VALUES ($1, -1, 'hyperion_ultra_deep_analysis')`,
            [user.id]
          );
        });
        consumedCreditReason = 'hyperion_ultra_deep_refund';
      }
    }

    // 3. Execute on bounded Hyperion UCI pool; refund quota/credit if search fails or aborts early
    let maxObservedDepth = 0;
    let analysis: EngineAnalysisResult;
    try {
      analysis = await ctx.hyperion.analyze({
        canonicalFen: req.canonicalFen,
        depth: req.depth,
        multipv: effectiveMultiPv,
        signal: streamHooks?.signal,
        onProgress: streamHooks?.onProgress
          ? partial => {
              maxObservedDepth = Math.max(maxObservedDepth, partial.depth);
              streamHooks.onProgress?.({
                canonicalFen: partial.canonicalFen,
                engineVersion: partial.engineVersion,
                mode: req.mode,
                depth: partial.depth,
                requestedDepth: req.depth,
                cappedByTime: false,
                multipv: partial.multipv,
                bestMoveUci: partial.bestMoveUci,
                bestMoveSan: partial.bestMoveSan,
                wdlWhite: partial.wdlWhite,
                lines: partial.lines,
                cached: false,
                creditConsumed: Boolean(consumedCreditReason),
              });
            }
          : undefined,
      });
    } catch (err) {
      const aborted = err instanceof HttpError && err.code === 'ANALYSIS_ABORTED';
      const shouldRefundCredit = !aborted || req.mode !== 'ultra' || maxObservedDepth <= 40;

      if (consumedQuickQuotaDate) {
        await ctx.db
          .query(
            `UPDATE daily_analysis_usage
             SET quick_uncached_count = GREATEST(0, quick_uncached_count - 1)
             WHERE user_id = $1 AND usage_date = $2::date`,
            [user.id, consumedQuickQuotaDate]
          )
          .catch(() => {});
      }
      if (consumedCreditReason && shouldRefundCredit) {
        await ctx.db
          .query(
            `INSERT INTO credit_ledger (user_id, delta, reason)
             VALUES ($1, 1, $2)`,
            [user.id, consumedCreditReason]
          )
          .catch(() => {});
      }
      throw err;
    }

    const reachedDepth = Math.max(1, analysis.depth);

    // 4. Persist honest reached depth in shared analysis_cache
    await ctx.db
      .query(
        `INSERT INTO analysis_cache (
           canonical_fen, depth, multipv, engine_version, lines_json, wdl_json
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
         ON CONFLICT (canonical_fen, depth, multipv, engine_version) DO UPDATE
           SET lines_json = EXCLUDED.lines_json,
               wdl_json = EXCLUDED.wdl_json,
               created_at = NOW()`,
        [
          analysis.canonicalFen,
          reachedDepth,
          effectiveMultiPv,
          analysis.engineVersion,
          JSON.stringify(analysis.lines),
          analysis.wdlWhite ? JSON.stringify(analysis.wdlWhite) : null,
        ]
      )
      .catch(() => {
        // Non-fatal cache write failure
      });

    return {
      canonicalFen: analysis.canonicalFen,
      engineVersion: analysis.engineVersion,
      mode: req.mode,
      depth: reachedDepth,
      requestedDepth: req.depth,
      cappedByTime: reachedDepth < req.depth,
      multipv: analysis.multipv,
      bestMoveUci: analysis.bestMoveUci,
      bestMoveSan: analysis.bestMoveSan,
      wdlWhite: analysis.wdlWhite,
      lines: analysis.lines,
      cached: false,
      creditConsumed: Boolean(consumedCreditReason),
    };
  }

  app.post('/api/v1/analysis/hyperion', requireAuth(ctx), async c => {
    const user = c.get('user');
    const body = await c.req.json();
    const result = await handleHyperionAnalysis(user, body);
    return c.json(result);
  });

  app.get('/api/v1/analysis/hyperion', requireAuth(ctx), async c => {
    const user = c.get('user');
    const depthParam = c.req.query('depth');
    const multipvParam = c.req.query('multipv');
    const modeQuery = c.req.query('mode');
    const parsedMode =
      modeQuery === 'deep' || modeQuery === 'ultra' || modeQuery === 'quick' ? modeQuery : undefined;
    const result = await handleHyperionAnalysis(user, {
      fen: c.req.query('fen') ?? '',
      mode: parsedMode,
      depth: depthParam ? Number.parseInt(depthParam, 10) : undefined,
      multipv: multipvParam ? Number.parseInt(multipvParam, 10) : undefined,
    });
    return c.json(result);
  });

  app.post('/api/v1/analysis/hyperion/stream', requireAuth(ctx), async c => {
    const user = c.get('user');
    const body = await c.req.json();

    // Validate before opening SSE headers so HTTP 400 still returns JSON cleanly
    analysisRequestSchema.parse(body);

    const encoder = new TextEncoder();
    const abortController = new AbortController();
    const onReqAbort = () => abortController.abort();
    c.req.raw.signal.addEventListener('abort', onReqAbort, { once: true });

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const sendEvent = (event: string, data: unknown) => {
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
            );
          } catch {
            // Stream closed by client
          }
        };

        void handleHyperionAnalysis(user, body, {
          signal: abortController.signal,
          onProgress: partial => {
            sendEvent('progress', partial);
          },
        })
          .then(result => {
            sendEvent('result', result);
            try {
              controller.close();
            } catch {
              // already closed
            }
          })
          .catch(err => {
            if (err instanceof HttpError && err.code === 'ANALYSIS_ABORTED') {
              try {
                controller.close();
              } catch {
                // already closed
              }
              return;
            }
            const status = err instanceof HttpError ? err.status : 500;
            const code = err instanceof HttpError ? err.code : 'INTERNAL_ERROR';
            const message = err instanceof Error ? err.message : 'Hyperion analysis failed.';
            sendEvent('error', { status, code, error: message });
            try {
              controller.close();
            } catch {
              // already closed
            }
          })
          .finally(() => {
            c.req.raw.signal.removeEventListener('abort', onReqAbort);
          });
      },
      cancel() {
        abortController.abort();
        c.req.raw.signal.removeEventListener('abort', onReqAbort);
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  return app;
}
