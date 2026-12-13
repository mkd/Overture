import { toCanonicalFen } from '@overture/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AuthEnv } from '../auth/middleware';
import { FREE_DAILY_QUICK_ANALYSES, getUserEntitlement } from '../billing/entitlements';
import {
  HttpError,
  parseJsonField,
  type EngineAnalysisLine,
  type ServerContext,
  type WdlStats,
} from '../context';

const analysisRequestSchema = z.object({
  fen: z.string().trim().min(10).max(200),
  mode: z.enum(['quick', 'deep']).default('quick'),
  depth: z.number().int().min(1).max(26).optional(),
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

function clampAnalysisRequest(input: z.infer<typeof analysisRequestSchema>): {
  canonicalFen: string;
  mode: 'quick' | 'deep';
  depth: number;
  multipv: number;
} {
  let canonicalFen: string;
  try {
    canonicalFen = toCanonicalFen(input.fen);
  } catch {
    throw new HttpError(400, 'Invalid FEN string.', 'INVALID_FEN');
  }

  if (input.mode === 'quick') {
    return {
      canonicalFen,
      mode: 'quick',
      depth: Math.max(8, Math.min(16, input.depth ?? 16)),
      multipv: 1,
    };
  }

  return {
    canonicalFen,
    mode: 'deep',
    depth: Math.max(17, Math.min(22, input.depth ?? 22)),
    multipv: Math.max(1, Math.min(5, input.multipv ?? 3)),
  };
}

export function createAnalysisRoutes(ctx: ServerContext): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();

  async function handleHyperionAnalysis(
    user: { id: string; role: 'user' | 'admin' },
    rawInput: unknown
  ) {
    const parsed = analysisRequestSchema.parse(rawInput);
    const req = clampAnalysisRequest(parsed);
    const engineVersion = ctx.hyperion.getStatus().version;
    const expectedEngineVersion =
      engineVersion && !['unavailable', 'missing', 'error', 'unresponsive'].includes(engineVersion)
        ? engineVersion
        : 'Hyperion 1.4';

    // 1. Cache-first lookup: exact or stronger cached entry satisfies request without consuming quota/credits
    const cacheRes = await ctx.db.query<CachedAnalysisRow>(
      `SELECT canonical_fen, depth, multipv, engine_version, lines_json, wdl_json
       FROM analysis_cache
       WHERE canonical_fen = $1
         AND engine_version = $2
         AND depth >= $3
         AND multipv >= $4
       ORDER BY depth ASC, multipv ASC
       LIMIT 1`,
      [req.canonicalFen, expectedEngineVersion, req.depth, req.multipv]
    );

    const cached = cacheRes.rows[0];
    if (cached) {
      const allLines = parseJsonField<EngineAnalysisLine[]>(cached.lines_json, []);
      const lines = allLines.slice(0, req.multipv);
      const primary = lines[0] ?? null;

      return {
        canonicalFen: cached.canonical_fen,
        engineVersion: cached.engine_version,
        mode: req.mode,
        depth: cached.depth,
        multipv: lines.length || req.multipv,
        bestMoveUci: primary?.pvUci[0] ?? null,
        bestMoveSan: primary?.pvSan[0] ?? null,
        wdlWhite: primary?.wdlWhite ?? parseJsonField<WdlStats | null>(cached.wdl_json, null),
        lines,
        cached: true,
        creditConsumed: false,
      };
    }

    // 2. Uncached quota / credit enforcement
    const entitlement = await getUserEntitlement(ctx.db, user);
    let consumedQuickQuotaDate: string | null = null;
    let consumedCredit = false;

    if (!entitlement.isPro) {
      if (req.mode === 'quick') {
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
      } else {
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
              'Deep MultiPV analysis requires Overture Pro or an analysis credit pack.',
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
        consumedCredit = true;
      }
    }

    // 3. Execute on bounded Hyperion UCI pool; refund quota/credit if engine fails
    let analysis;
    try {
      analysis = await ctx.hyperion.analyze({
        canonicalFen: req.canonicalFen,
        depth: req.depth,
        multipv: req.multipv,
      });
    } catch (err) {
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
      if (consumedCredit) {
        await ctx.db
          .query(
            `INSERT INTO credit_ledger (user_id, delta, reason)
             VALUES ($1, 1, 'hyperion_deep_refund')`,
            [user.id]
          )
          .catch(() => {});
      }
      throw err;
    }

    // 4. Persist in shared analysis_cache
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
          req.depth,
          req.multipv,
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
      depth: analysis.depth,
      multipv: analysis.multipv,
      bestMoveUci: analysis.bestMoveUci,
      bestMoveSan: analysis.bestMoveSan,
      wdlWhite: analysis.wdlWhite,
      lines: analysis.lines,
      cached: false,
      creditConsumed: consumedCredit,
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
    const result = await handleHyperionAnalysis(user, {
      fen: c.req.query('fen') ?? '',
      mode: c.req.query('mode') === 'deep' ? 'deep' : 'quick',
      depth: depthParam ? Number.parseInt(depthParam, 10) : undefined,
      multipv: multipvParam ? Number.parseInt(multipvParam, 10) : undefined,
    });
    return c.json(result);
  });

  return app;
}
