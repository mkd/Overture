import {
  RepertoireGraph,
  buildDrillSession,
  estimateTargetReps,
  previewSrsIntervals,
  reviewSrsCard,
  suggestRating,
  type DrillSequence,
  type RepertoireMoveEdge,
  type SessionDurationMinutes,
  type SrsCardRecord,
  type SrsRating,
} from '@overture/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AuthEnv } from '../auth/middleware';
import { HttpError, toIso, type ServerContext } from '../context';
import {
  loadRepertoireGraphBundle,
  mapCardRow,
  mapChapterRow,
  mapMoveRow,
  type ChapterRow,
  type MoveRow,
  type RepertoireRow,
  type SrsCardRow,
} from '../repertoires/routes';

const sessionSchema = z.object({
  repertoireId: z.string().uuid().optional(),
  chapterId: z.string().uuid().optional(),
  durationMinutes: z.union([z.literal(5), z.literal(10), z.literal(15)]).optional(),
  maxReps: z.number().int().min(1).max(100).optional(),
  includeNew: z.boolean().default(true),
  leadInPlies: z.number().int().min(0).max(6).default(2),
  maxChainLength: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(3),
});

const reviewSchema = z.object({
  cardId: z.string().uuid(),
  rating: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  correct: z.boolean().optional(),
  usedHint: z.boolean().optional(),
  elapsedMs: z.number().int().min(0).max(3_600_000).default(3000),
  chainLength: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
});

function computeUtcStreakDays(reviewedDates: string[], todayUtc: string): number {
  if (reviewedDates.length === 0) return 0;
  const dateSet = new Set(reviewedDates);

  let cursor = new Date(`${todayUtc}T00:00:00.000Z`);
  if (!dateSet.has(todayUtc)) {
    cursor = new Date(cursor.getTime() - 86_400_000);
    if (!dateSet.has(cursor.toISOString().slice(0, 10))) {
      return 0;
    }
  }

  let streak = 0;
  while (dateSet.has(cursor.toISOString().slice(0, 10))) {
    streak++;
    cursor = new Date(cursor.getTime() - 86_400_000);
  }
  return streak;
}

export function createDrillRoutes(ctx: ServerContext): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const auth = requireAuth(ctx);

  app.post('/api/v1/drills/session', auth, async c => {
    const user = c.get('user');
    const body = sessionSchema.parse(await c.req.json());
    const durationMinutes: SessionDurationMinutes =
      body.durationMinutes ?? user.preferred_session_minutes ?? 10;
    const targetReps = body.maxReps ?? estimateTargetReps(durationMinutes);
    const now = new Date();

    if (body.repertoireId) {
      const bundle = await loadRepertoireGraphBundle(ctx.db, user.id, body.repertoireId);
      let chapterEntryFen = bundle.graph.startFen;

      if (body.chapterId) {
        const chapter = bundle.chapters.find(ch => ch.id === body.chapterId);
        if (!chapter) {
          throw new HttpError(404, 'Chapter not found.', 'CHAPTER_NOT_FOUND');
        }
        chapterEntryFen = chapter.entryFen;
      }

      const sequences = buildDrillSession({
        graph: bundle.graph,
        cards: bundle.cards,
        now,
        durationMinutes,
        maxReps: targetReps,
        chapterEntryFen,
        includeNew: body.includeNew,
        leadInPlies: body.leadInPlies,
        maxChainLength: body.maxChainLength,
      });

      const totalSteps = sequences.reduce((sum, seq) => sum + seq.steps.length, 0);
      return c.json({
        durationMinutes,
        targetReps,
        totalSteps,
        sequences,
      });
    }

    // Aggregate across all user repertoires
    const repsRes = await ctx.db.query<RepertoireRow>(
      `SELECT id, user_id, name, side, start_fen, created_at, updated_at
       FROM repertoires
       WHERE user_id = $1
       ORDER BY updated_at DESC`,
      [user.id]
    );
    if (repsRes.rows.length === 0) {
      return c.json({
        durationMinutes,
        targetReps,
        totalSteps: 0,
        sequences: [],
      });
    }

    const repIds = repsRes.rows.map(r => r.id);
    const [movesRes, cardsRes] = await Promise.all([
      ctx.db.query<MoveRow>(
        `SELECT id, repertoire_id, from_fen, uci, san, to_fen, priority,
                comment, nags, arrows_json, created_at, updated_at
         FROM repertoire_moves
         WHERE repertoire_id = ANY($1::uuid[])`,
        [repIds]
      ),
      ctx.db.query<SrsCardRow>(
        `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
                elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
                due_at, last_reviewed_at, created_at, updated_at
         FROM srs_cards
         WHERE user_id = $1 AND repertoire_id = ANY($2::uuid[])`,
        [user.id, repIds]
      ),
    ]);

    const movesByRep = new Map<string, RepertoireMoveEdge[]>();
    for (const row of movesRes.rows) {
      const list = movesByRep.get(row.repertoire_id) ?? [];
      list.push(mapMoveRow(row));
      movesByRep.set(row.repertoire_id, list);
    }

    const cardsByRep = new Map<string, SrsCardRecord[]>();
    for (const row of cardsRes.rows) {
      const list = cardsByRep.get(row.repertoire_id) ?? [];
      list.push(mapCardRow(row));
      cardsByRep.set(row.repertoire_id, list);
    }

    const allSequences: DrillSequence[] = [];
    for (const rep of repsRes.rows) {
      const graph = new RepertoireGraph({
        id: rep.id,
        name: rep.name,
        side: rep.side,
        startFen: rep.start_fen,
        moves: movesByRep.get(rep.id) ?? [],
      });
      const repSeqs = buildDrillSession({
        graph,
        cards: cardsByRep.get(rep.id) ?? [],
        now,
        durationMinutes,
        maxReps: targetReps,
        includeNew: body.includeNew,
        leadInPlies: body.leadInPlies,
        maxChainLength: body.maxChainLength,
      });
      allSequences.push(...repSeqs);
    }

    const trimmed: DrillSequence[] = [];
    let totalSteps = 0;
    for (const seq of allSequences) {
      if (totalSteps >= targetReps) break;
      const remaining = targetReps - totalSteps;
      if (seq.steps.length <= remaining) {
        trimmed.push(seq);
        totalSteps += seq.steps.length;
      } else {
        const slicedSteps = seq.steps.slice(0, remaining);
        trimmed.push({ ...seq, steps: slicedSteps });
        totalSteps += slicedSteps.length;
      }
    }

    return c.json({
      durationMinutes,
      targetReps,
      totalSteps,
      sequences: trimmed,
    });
  });

  app.post('/api/v1/drills/review', auth, async c => {
    const user = c.get('user');
    const body = reviewSchema.parse(await c.req.json());
    const now = new Date();

    const result = await ctx.db.transaction(async tx => {
      const cardRes = await tx.query<SrsCardRow>(
        `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
                elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
                due_at, last_reviewed_at, created_at, updated_at
         FROM srs_cards
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [body.cardId, user.id]
      );
      const row = cardRes.rows[0];
      if (!row) {
        throw new HttpError(404, 'SRS card not found.', 'CARD_NOT_FOUND');
      }

      const card = mapCardRow(row);
      const rating: SrsRating =
        body.rating ??
        suggestRating({
          correct: body.correct ?? true,
          usedHint: body.usedHint ?? false,
          elapsedMs: body.elapsedMs,
          previousState: card.state,
        });

      const reviewed = reviewSrsCard(card, rating, now);

      await tx.query(
        `UPDATE srs_cards
         SET stability = $1,
             difficulty = $2,
             elapsed_days = $3,
             scheduled_days = $4,
             reps = $5,
             lapses = $6,
             learning_steps = $7,
             state = $8,
             due_at = $9::timestamptz,
             last_reviewed_at = $10::timestamptz,
             updated_at = NOW()
         WHERE id = $11 AND user_id = $12`,
        [
          reviewed.card.stability,
          reviewed.card.difficulty,
          reviewed.card.elapsedDays,
          reviewed.card.scheduledDays,
          reviewed.card.reps,
          reviewed.card.lapses,
          reviewed.card.learningSteps,
          reviewed.card.state,
          reviewed.card.dueAt,
          reviewed.card.lastReviewedAt,
          card.id,
          user.id,
        ]
      );

      const logRes = await tx.query<{ id: string }>(
        `INSERT INTO review_logs (user_id, card_id, rating, elapsed_ms, chain_length, reviewed_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz)
         RETURNING id`,
        [user.id, card.id, rating, body.elapsedMs, body.chainLength, now.toISOString()]
      );

      return {
        rating,
        card: reviewed.card,
        scheduledDays: reviewed.scheduledDays,
        retrievability: reviewed.retrievability,
        intervalPreview: previewSrsIntervals(reviewed.card, now),
        reviewLogId: logRes.rows[0]?.id ?? null,
      };
    });

    return c.json(result);
  });

  app.get('/api/v1/stats/overview', auth, async c => {
    const user = c.get('user');
    const now = new Date();
    const todayUtc = now.toISOString().slice(0, 10);

    const [repsRes, activityRes, streakRes] = await Promise.all([
      ctx.db.query<RepertoireRow>(
        `SELECT id, user_id, name, side, start_fen, created_at, updated_at
         FROM repertoires
         WHERE user_id = $1
         ORDER BY updated_at DESC`,
        [user.id]
      ),
      ctx.db.query<{
        reviews_today: number;
        reviews_last_7_days: number;
        last_reviewed_at: Date | string | null;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE (reviewed_at AT TIME ZONE 'UTC')::date = $2::date)::int AS reviews_today,
           COUNT(*) FILTER (WHERE reviewed_at >= NOW() - INTERVAL '7 days')::int AS reviews_last_7_days,
           MAX(reviewed_at) AS last_reviewed_at
         FROM review_logs
         WHERE user_id = $1`,
        [user.id, todayUtc]
      ),
      ctx.db.query<{ day: string }>(
        `SELECT DISTINCT TO_CHAR((reviewed_at AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS day
         FROM review_logs
         WHERE user_id = $1 AND reviewed_at >= NOW() - INTERVAL '366 days'
         ORDER BY day DESC`,
        [user.id]
      ),
    ]);

    const repIds = repsRes.rows.map(r => r.id);
    const [movesRes, cardsRes] = repIds.length
      ? await Promise.all([
          ctx.db.query<MoveRow>(
            `SELECT id, repertoire_id, from_fen, uci, san, to_fen, priority,
                    comment, nags, arrows_json, created_at, updated_at
             FROM repertoire_moves
             WHERE repertoire_id = ANY($1::uuid[])`,
            [repIds]
          ),
          ctx.db.query<SrsCardRow>(
            `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
                    elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
                    due_at, last_reviewed_at, created_at, updated_at
             FROM srs_cards
             WHERE user_id = $1 AND repertoire_id = ANY($2::uuid[])`,
            [user.id, repIds]
          ),
        ])
      : [{ rows: [] as MoveRow[] }, { rows: [] as SrsCardRow[] }];

    const movesByRep = new Map<string, RepertoireMoveEdge[]>();
    for (const row of movesRes.rows) {
      const list = movesByRep.get(row.repertoire_id) ?? [];
      list.push(mapMoveRow(row));
      movesByRep.set(row.repertoire_id, list);
    }

    const cardsByRep = new Map<string, SrsCardRecord[]>();
    for (const row of cardsRes.rows) {
      const list = cardsByRep.get(row.repertoire_id) ?? [];
      list.push(mapCardRow(row));
      cardsByRep.set(row.repertoire_id, list);
    }

    const totals = {
      totalPlayerMoves: 0,
      movesDue: 0,
      newMoves: 0,
      positionsMastered: 0,
      linesTotal: 0,
      linesMemorized: 0,
    };

    const repertoires = repsRes.rows.map(rep => {
      const graph = new RepertoireGraph({
        id: rep.id,
        name: rep.name,
        side: rep.side,
        startFen: rep.start_fen,
        moves: movesByRep.get(rep.id) ?? [],
      });
      const metrics = graph.computeMetrics(cardsByRep.get(rep.id) ?? [], now);
      totals.totalPlayerMoves += metrics.totalPlayerMoves;
      totals.movesDue += metrics.movesDue;
      totals.newMoves += metrics.newMoves;
      totals.positionsMastered += metrics.positionsMastered;
      totals.linesTotal += metrics.linesTotal;
      totals.linesMemorized += metrics.linesMemorized;

      return {
        repertoireId: rep.id,
        name: rep.name,
        side: rep.side,
        metrics,
      };
    });

    const act = activityRes.rows[0];
    const reviewedDays = streakRes.rows.map(r => r.day);

    return c.json({
      totals,
      repertoires,
      reviewsToday: act?.reviews_today ?? 0,
      reviewsLast7Days: act?.reviews_last_7_days ?? 0,
      dailyStreakDays: computeUtcStreakDays(reviewedDays, todayUtc),
      lastReviewedAt: toIso(act?.last_reviewed_at ?? null),
    });
  });

  app.get('/api/v1/sync', auth, async c => {
    const user = c.get('user');
    const sinceParam = c.req.query('since')?.trim();
    let sinceIso: string | null = null;

    if (sinceParam) {
      const parsed = new Date(sinceParam);
      if (Number.isNaN(parsed.getTime())) {
        throw new HttpError(400, 'Invalid "since" ISO timestamp.', 'INVALID_TIMESTAMP');
      }
      sinceIso = parsed.toISOString();
    }

    const syncedAt = new Date().toISOString();

    const [repsRes, chaptersRes, movesRes, cardsRes] = await Promise.all([
      sinceIso
        ? ctx.db.query<RepertoireRow>(
            `SELECT id, user_id, name, side, start_fen, created_at, updated_at
             FROM repertoires
             WHERE user_id = $1 AND updated_at >= $2::timestamptz
             ORDER BY updated_at ASC`,
            [user.id, sinceIso]
          )
        : ctx.db.query<RepertoireRow>(
            `SELECT id, user_id, name, side, start_fen, created_at, updated_at
             FROM repertoires
             WHERE user_id = $1
             ORDER BY updated_at ASC`,
            [user.id]
          ),
      sinceIso
        ? ctx.db.query<ChapterRow>(
            `SELECT ch.id, ch.repertoire_id, ch.name, ch.entry_fen, ch.entry_ply,
                    ch.entry_moves_uci, ch.entry_pgn, ch.sort_order, ch.created_at, ch.updated_at
             FROM repertoire_chapters ch
             JOIN repertoires r ON r.id = ch.repertoire_id
             WHERE r.user_id = $1 AND ch.updated_at >= $2::timestamptz
             ORDER BY ch.updated_at ASC`,
            [user.id, sinceIso]
          )
        : ctx.db.query<ChapterRow>(
            `SELECT ch.id, ch.repertoire_id, ch.name, ch.entry_fen, ch.entry_ply,
                    ch.entry_moves_uci, ch.entry_pgn, ch.sort_order, ch.created_at, ch.updated_at
             FROM repertoire_chapters ch
             JOIN repertoires r ON r.id = ch.repertoire_id
             WHERE r.user_id = $1
             ORDER BY ch.sort_order ASC, ch.created_at ASC`,
            [user.id]
          ),
      sinceIso
        ? ctx.db.query<MoveRow>(
            `SELECT rm.id, rm.repertoire_id, rm.from_fen, rm.uci, rm.san, rm.to_fen,
                    rm.priority, rm.comment, rm.nags, rm.arrows_json, rm.created_at, rm.updated_at
             FROM repertoire_moves rm
             JOIN repertoires r ON r.id = rm.repertoire_id
             WHERE r.user_id = $1 AND rm.updated_at >= $2::timestamptz
             ORDER BY rm.updated_at ASC`,
            [user.id, sinceIso]
          )
        : ctx.db.query<MoveRow>(
            `SELECT rm.id, rm.repertoire_id, rm.from_fen, rm.uci, rm.san, rm.to_fen,
                    rm.priority, rm.comment, rm.nags, rm.arrows_json, rm.created_at, rm.updated_at
             FROM repertoire_moves rm
             JOIN repertoires r ON r.id = rm.repertoire_id
             WHERE r.user_id = $1
             ORDER BY rm.priority ASC, rm.san ASC`,
            [user.id]
          ),
      sinceIso
        ? ctx.db.query<SrsCardRow>(
            `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
                    elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
                    due_at, last_reviewed_at, created_at, updated_at
             FROM srs_cards
             WHERE user_id = $1 AND updated_at >= $2::timestamptz
             ORDER BY updated_at ASC`,
            [user.id, sinceIso]
          )
        : ctx.db.query<SrsCardRow>(
            `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
                    elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
                    due_at, last_reviewed_at, created_at, updated_at
             FROM srs_cards
             WHERE user_id = $1
             ORDER BY due_at ASC`,
            [user.id]
          ),
    ]);

    return c.json({
      syncedAt,
      repertoires: repsRes.rows.map(rep => ({
        id: rep.id,
        name: rep.name,
        side: rep.side,
        startFen: rep.start_fen,
        createdAt: toIso(rep.created_at),
        updatedAt: toIso(rep.updated_at),
      })),
      chapters: chaptersRes.rows.map(mapChapterRow),
      moves: movesRes.rows.map(mapMoveRow),
      cards: cardsRes.rows.map(mapCardRow),
    });
  });

  return app;
}
