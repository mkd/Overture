import {
  START_CANONICAL_FEN,
  RepertoireGraph,
  applyMove,
  createNewSrsCard,
  exportGraphToPgn,
  isPlayerTurn,
  parsePgnToEdges,
  toCanonicalFen,
  type BoardArrow,
  type RepertoireChapter,
  type RepertoireMoveEdge,
  type Side,
  type SrsCardRecord,
} from '@overture/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, type AuthEnv } from '../auth/middleware';
import { computePgnEntryPosition } from './tabiya';
import {
  FREE_MAX_REPERTOIRES,
  FREE_MAX_TOTAL_MOVES,
  getUserEntitlement,
} from '../billing/entitlements';
import { HttpError, parseJsonField, toIso, type ServerContext } from '../context';
import type { DbQueryable } from '../db/client';

export interface RepertoireRow {
  id: string;
  user_id: string;
  name: string;
  side: Side;
  start_fen: string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface ChapterRow {
  id: string;
  repertoire_id: string;
  name: string;
  entry_fen: string;
  entry_ply: number;
  entry_moves_uci: string[] | string;
  entry_pgn: string;
  sort_order: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface MoveRow {
  id: string;
  repertoire_id: string;
  from_fen: string;
  uci: string;
  san: string;
  to_fen: string;
  priority: number;
  comment: string | null;
  nags: number[];
  arrows_json: BoardArrow[] | string;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface SrsCardRow {
  id: string;
  user_id: string;
  repertoire_id: string;
  from_fen: string;
  uci: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  learning_steps: number;
  state: 'new' | 'learning' | 'review' | 'relearning';
  due_at: Date | string;
  last_reviewed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export function mapMoveRow(row: MoveRow): RepertoireMoveEdge {
  const arrows = parseJsonField<BoardArrow[]>(row.arrows_json, []);
  return {
    id: row.id,
    repertoireId: row.repertoire_id,
    fromFen: row.from_fen,
    uci: row.uci,
    san: row.san,
    toFen: row.to_fen,
    priority: row.priority,
    comment: row.comment ?? undefined,
    nags: row.nags && row.nags.length > 0 ? row.nags : undefined,
    arrows: arrows.length > 0 ? arrows : undefined,
  };
}

export function mapChapterRow(row: ChapterRow): RepertoireChapter & {
  entryPgn: string;
  sortOrder: number;
  createdAt: string | null;
  updatedAt: string | null;
} {
  return {
    id: row.id,
    repertoireId: row.repertoire_id,
    name: row.name,
    entryFen: row.entry_fen,
    entryMovesUci: parseJsonField<string[]>(row.entry_moves_uci, []),
    entryPly: row.entry_ply,
    entryPgn: row.entry_pgn,
    sortOrder: row.sort_order,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export function mapCardRow(row: SrsCardRow): SrsCardRecord {
  return {
    id: row.id,
    repertoireId: row.repertoire_id,
    fromFen: row.from_fen,
    targetUci: row.uci,
    state: row.state,
    stability: Number(row.stability),
    difficulty: Number(row.difficulty),
    elapsedDays: Number(row.elapsed_days),
    scheduledDays: Number(row.scheduled_days),
    reps: Number(row.reps),
    lapses: Number(row.lapses),
    learningSteps: Number(row.learning_steps),
    dueAt: toIso(row.due_at) ?? new Date().toISOString(),
    lastReviewedAt: toIso(row.last_reviewed_at),
  };
}

export async function loadOwnedRepertoire(
  db: DbQueryable,
  userId: string,
  repertoireId: string
): Promise<RepertoireRow> {
  const res = await db.query<RepertoireRow>(
    `SELECT id, user_id, name, side, start_fen, created_at, updated_at
     FROM repertoires
     WHERE id = $1 AND user_id = $2`,
    [repertoireId, userId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new HttpError(404, 'Repertoire not found.', 'REPERTOIRE_NOT_FOUND');
  }
  return row;
}

export async function loadRepertoireGraphBundle(
  db: DbQueryable,
  userId: string,
  repertoireId: string
) {
  const repertoire = await loadOwnedRepertoire(db, userId, repertoireId);
  const [chaptersRes, movesRes, cardsRes] = await Promise.all([
    db.query<ChapterRow>(
      `SELECT id, repertoire_id, name, entry_fen, entry_ply, entry_moves_uci,
              entry_pgn, sort_order, created_at, updated_at
       FROM repertoire_chapters
       WHERE repertoire_id = $1
       ORDER BY sort_order ASC, created_at ASC`,
      [repertoireId]
    ),
    db.query<MoveRow>(
      `SELECT id, repertoire_id, from_fen, uci, san, to_fen, priority,
              comment, nags, arrows_json, created_at, updated_at
       FROM repertoire_moves
       WHERE repertoire_id = $1
       ORDER BY priority ASC, san ASC`,
      [repertoireId]
    ),
    db.query<SrsCardRow>(
      `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
              elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
              due_at, last_reviewed_at, created_at, updated_at
       FROM srs_cards
       WHERE user_id = $1 AND repertoire_id = $2`,
      [userId, repertoireId]
    ),
  ]);

  const chapters = chaptersRes.rows.map(mapChapterRow);
  const moves = movesRes.rows.map(mapMoveRow);
  const cards = cardsRes.rows.map(mapCardRow);

  const graph = new RepertoireGraph({
    id: repertoire.id,
    name: repertoire.name,
    side: repertoire.side,
    startFen: repertoire.start_fen,
    moves,
    chapters,
  });

  return { repertoire, chapters, moves, cards, graph };
}

async function ensureSrsCardForPlayerMove(
  tx: DbQueryable,
  userId: string,
  repertoireId: string,
  side: Side,
  fromFen: string,
  uci: string
): Promise<void> {
  if (!isPlayerTurn(fromFen, side)) return;
  const fresh = createNewSrsCard({
    id: crypto.randomUUID(),
    repertoireId,
    fromFen,
    targetUci: uci,
  });
  await tx.query(
    `INSERT INTO srs_cards (
       id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
       elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
       due_at, last_reviewed_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::timestamptz, NULL)
     ON CONFLICT (user_id, repertoire_id, from_fen, uci) DO NOTHING`,
    [
      fresh.id,
      userId,
      repertoireId,
      fresh.fromFen,
      fresh.targetUci,
      fresh.stability,
      fresh.difficulty,
      fresh.elapsedDays,
      fresh.scheduledDays,
      fresh.reps,
      fresh.lapses,
      fresh.learningSteps,
      fresh.state,
      fresh.dueAt,
    ]
  );
}

const arrowSchema = z.object({
  from: z.string().regex(/^[a-h][1-8]$/i),
  to: z.string().regex(/^[a-h][1-8]$/i),
  color: z.enum(['brass', 'sage', 'crimson']).optional(),
});

const createRepertoireSchema = z.object({
  name: z.string().trim().min(1).max(120),
  side: z.enum(['white', 'black']),
  startFen: z.string().trim().min(10).max(200).optional(),
});

const patchRepertoireSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const createChapterSchema = z.object({
  name: z.string().trim().min(1).max(120),
  entryFen: z.string().trim().min(10).max(200).optional(),
  entryPly: z.number().int().min(0).max(400).optional(),
  entryMovesUci: z.array(z.string().trim().min(4).max(5)).optional(),
  entryPgn: z.string().max(4000).optional(),
  sortOrder: z.number().int().min(0).max(10000).optional(),
});

const patchChapterSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    entryFen: z.string().trim().min(10).max(200).optional(),
    entryPly: z.number().int().min(0).max(400).optional(),
    entryMovesUci: z.array(z.string().trim().min(4).max(5)).optional(),
    entryPgn: z.string().max(4000).optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
  })
  .refine(data => Object.values(data).some(v => v !== undefined), {
    message: 'At least one chapter field must be provided.',
  });

const addMoveSchema = z
  .object({
    fromFen: z.string().trim().min(10).max(200),
    move: z.string().trim().min(2).max(12).optional(),
    uci: z.string().trim().min(4).max(5).optional(),
    san: z.string().trim().min(2).max(12).optional(),
    priority: z.number().int().min(0).max(1000).default(0),
    comment: z.string().max(4000).optional(),
    nags: z.array(z.number().int().min(1).max(255)).max(12).optional(),
    arrows: z.array(arrowSchema).max(20).optional(),
  })
  .refine(data => Boolean(data.move || data.uci || data.san), {
    message: 'A move (move, uci, or san) is required.',
  });

const patchMoveSchema = z
  .object({
    priority: z.number().int().min(0).max(1000).optional(),
    comment: z.string().max(4000).nullable().optional(),
    nags: z.array(z.number().int().min(1).max(255)).max(12).optional(),
    arrows: z.array(arrowSchema).max(20).optional(),
  })
  .refine(data => Object.values(data).some(v => v !== undefined), {
    message: 'At least one move field must be provided.',
  });

const importPgnSchema = z.object({
  pgn: z.string().trim().min(1).max(2_000_000),
  chapterName: z.string().trim().min(1).max(120).optional(),
});

export function createRepertoireRoutes(ctx: ServerContext): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const auth = requireAuth(ctx);

  app.get('/api/v1/repertoires', auth, async c => {
    const user = c.get('user');
    const repsRes = await ctx.db.query<RepertoireRow>(
      `SELECT id, user_id, name, side, start_fen, created_at, updated_at
       FROM repertoires
       WHERE user_id = $1
       ORDER BY updated_at DESC, created_at ASC`,
      [user.id]
    );

    if (repsRes.rows.length === 0) {
      return c.json({ repertoires: [] });
    }

    const repIds = repsRes.rows.map(r => r.id);
    const [chaptersRes, movesRes, cardsRes] = await Promise.all([
      ctx.db.query<ChapterRow>(
        `SELECT id, repertoire_id, name, entry_fen, entry_ply, entry_moves_uci,
                entry_pgn, sort_order, created_at, updated_at
         FROM repertoire_chapters
         WHERE repertoire_id = ANY($1::uuid[])
         ORDER BY sort_order ASC, created_at ASC`,
        [repIds]
      ),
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

    const chaptersByRep = new Map<string, ReturnType<typeof mapChapterRow>[]>();
    for (const row of chaptersRes.rows) {
      const list = chaptersByRep.get(row.repertoire_id) ?? [];
      list.push(mapChapterRow(row));
      chaptersByRep.set(row.repertoire_id, list);
    }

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

    const now = new Date();
    const summaries = repsRes.rows.map(rep => {
      const repChapters = chaptersByRep.get(rep.id) ?? [];
      const repMoves = movesByRep.get(rep.id) ?? [];
      const repCards = cardsByRep.get(rep.id) ?? [];
      const graph = new RepertoireGraph({
        id: rep.id,
        name: rep.name,
        side: rep.side,
        startFen: rep.start_fen,
        moves: repMoves,
        chapters: repChapters,
      });

      return {
        id: rep.id,
        name: rep.name,
        side: rep.side,
        startFen: rep.start_fen,
        chapterCount: repChapters.length,
        chapters: repChapters,
        moveCount: repMoves.length,
        metrics: graph.computeMetrics(repCards, now),
        createdAt: toIso(rep.created_at),
        updatedAt: toIso(rep.updated_at),
      };
    });

    return c.json({ repertoires: summaries });
  });

  app.post('/api/v1/repertoires', auth, async c => {
    const user = c.get('user');
    const body = createRepertoireSchema.parse(await c.req.json());

    let startFen = START_CANONICAL_FEN;
    if (body.startFen) {
      try {
        startFen = toCanonicalFen(body.startFen);
      } catch {
        throw new HttpError(400, 'Invalid startFen.', 'INVALID_FEN');
      }
    }

    const entitlement = await getUserEntitlement(ctx.db, user);
    if (!entitlement.isPro) {
      const countRes = await ctx.db.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM repertoires WHERE user_id = $1`,
        [user.id]
      );
      if ((countRes.rows[0]?.cnt ?? 0) >= FREE_MAX_REPERTOIRES) {
        throw new HttpError(
          402,
          `Free tier allows up to ${FREE_MAX_REPERTOIRES} repertoires. Upgrade to Overture Pro for unlimited repertoires.`,
          'LIMIT_EXCEEDED',
          { limit: FREE_MAX_REPERTOIRES }
        );
      }
    }

    const inserted = await ctx.db.query<RepertoireRow>(
      `INSERT INTO repertoires (user_id, name, side, start_fen)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, name, side, start_fen, created_at, updated_at`,
      [user.id, body.name, body.side, startFen]
    );
    const rep = inserted.rows[0];
    if (!rep) {
      throw new HttpError(500, 'Failed to create repertoire.');
    }

    const graph = new RepertoireGraph({
      id: rep.id,
      name: rep.name,
      side: rep.side,
      startFen: rep.start_fen,
      moves: [],
    });

    return c.json(
      {
        repertoire: {
          id: rep.id,
          name: rep.name,
          side: rep.side,
          startFen: rep.start_fen,
          createdAt: toIso(rep.created_at),
          updatedAt: toIso(rep.updated_at),
        },
        chapters: [],
        moves: [],
        metrics: graph.computeMetrics([]),
      },
      201
    );
  });

  app.get('/api/v1/repertoires/:id', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const bundle = await loadRepertoireGraphBundle(ctx.db, user.id, repertoireId);

    return c.json({
      repertoire: {
        id: bundle.repertoire.id,
        name: bundle.repertoire.name,
        side: bundle.repertoire.side,
        startFen: bundle.repertoire.start_fen,
        createdAt: toIso(bundle.repertoire.created_at),
        updatedAt: toIso(bundle.repertoire.updated_at),
      },
      chapters: bundle.chapters,
      moves: bundle.moves,
      cards: bundle.cards,
      metrics: bundle.graph.computeMetrics(bundle.cards),
    });
  });

  app.patch('/api/v1/repertoires/:id', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const body = patchRepertoireSchema.parse(await c.req.json());

    const res = await ctx.db.query<RepertoireRow>(
      `UPDATE repertoires
       SET name = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3
       RETURNING id, user_id, name, side, start_fen, created_at, updated_at`,
      [body.name, repertoireId, user.id]
    );
    const rep = res.rows[0];
    if (!rep) {
      throw new HttpError(404, 'Repertoire not found.', 'REPERTOIRE_NOT_FOUND');
    }

    return c.json({
      repertoire: {
        id: rep.id,
        name: rep.name,
        side: rep.side,
        startFen: rep.start_fen,
        createdAt: toIso(rep.created_at),
        updatedAt: toIso(rep.updated_at),
      },
    });
  });

  app.delete('/api/v1/repertoires/:id', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const res = await ctx.db.query<{ id: string }>(
      `DELETE FROM repertoires WHERE id = $1 AND user_id = $2 RETURNING id`,
      [repertoireId, user.id]
    );
    if (!res.rows[0]) {
      throw new HttpError(404, 'Repertoire not found.', 'REPERTOIRE_NOT_FOUND');
    }
    return c.json({ ok: true, id: repertoireId });
  });

  app.post('/api/v1/repertoires/:id/chapters', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const body = createChapterSchema.parse(await c.req.json());
    const rep = await loadOwnedRepertoire(ctx.db, user.id, repertoireId);

    let entryFen = rep.start_fen;
    if (body.entryFen) {
      try {
        entryFen = toCanonicalFen(body.entryFen);
      } catch {
        throw new HttpError(400, 'Invalid chapter entryFen.', 'INVALID_FEN');
      }
    }

    const entryMovesUci = (body.entryMovesUci ?? []).map(m => m.toLowerCase());
    const entryPly = body.entryPly ?? entryMovesUci.length;

    const inserted = await ctx.db.query<ChapterRow>(
      `INSERT INTO repertoire_chapters (
         repertoire_id, name, entry_fen, entry_ply, entry_moves_uci, entry_pgn, sort_order
       )
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       RETURNING id, repertoire_id, name, entry_fen, entry_ply, entry_moves_uci,
                 entry_pgn, sort_order, created_at, updated_at`,
      [
        repertoireId,
        body.name,
        entryFen,
        entryPly,
        JSON.stringify(entryMovesUci),
        body.entryPgn ?? '',
        body.sortOrder ?? 0,
      ]
    );

    const chapter = inserted.rows[0];
    if (!chapter) {
      throw new HttpError(500, 'Failed to create chapter.');
    }

    return c.json({ chapter: mapChapterRow(chapter) }, 201);
  });

  app.patch('/api/v1/repertoires/:id/chapters/:chapterId', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const chapterId = c.req.param('chapterId');
    const body = patchChapterSchema.parse(await c.req.json());
    await loadOwnedRepertoire(ctx.db, user.id, repertoireId);

    let entryFen: string | null = null;
    if (body.entryFen) {
      try {
        entryFen = toCanonicalFen(body.entryFen);
      } catch {
        throw new HttpError(400, 'Invalid chapter entryFen.', 'INVALID_FEN');
      }
    }

    const updated = await ctx.db.query<ChapterRow>(
      `UPDATE repertoire_chapters
       SET name = COALESCE($1, name),
           entry_fen = COALESCE($2, entry_fen),
           entry_ply = COALESCE($3, entry_ply),
           entry_moves_uci = COALESCE($4::jsonb, entry_moves_uci),
           entry_pgn = COALESCE($5, entry_pgn),
           sort_order = COALESCE($6, sort_order),
           updated_at = NOW()
       WHERE id = $7 AND repertoire_id = $8
       RETURNING id, repertoire_id, name, entry_fen, entry_ply, entry_moves_uci,
                 entry_pgn, sort_order, created_at, updated_at`,
      [
        body.name ?? null,
        entryFen,
        body.entryPly ?? null,
        body.entryMovesUci ? JSON.stringify(body.entryMovesUci.map(m => m.toLowerCase())) : null,
        body.entryPgn ?? null,
        body.sortOrder ?? null,
        chapterId,
        repertoireId,
      ]
    );

    const chapter = updated.rows[0];
    if (!chapter) {
      throw new HttpError(404, 'Chapter not found.', 'CHAPTER_NOT_FOUND');
    }

    return c.json({ chapter: mapChapterRow(chapter) });
  });

  app.delete('/api/v1/repertoires/:id/chapters/:chapterId', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const chapterId = c.req.param('chapterId');
    await loadOwnedRepertoire(ctx.db, user.id, repertoireId);

    const res = await ctx.db.query<{ id: string }>(
      `DELETE FROM repertoire_chapters WHERE id = $1 AND repertoire_id = $2 RETURNING id`,
      [chapterId, repertoireId]
    );
    if (!res.rows[0]) {
      throw new HttpError(404, 'Chapter not found.', 'CHAPTER_NOT_FOUND');
    }
    return c.json({ ok: true, id: chapterId });
  });

  app.post('/api/v1/repertoires/:id/moves', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const body = addMoveSchema.parse(await c.req.json());
    const rep = await loadOwnedRepertoire(ctx.db, user.id, repertoireId);

    const moveInput = body.move ?? body.uci ?? body.san ?? '';
    const played = applyMove(body.fromFen, moveInput);
    if (!played) {
      throw new HttpError(400, 'Illegal move or invalid FEN.', 'ILLEGAL_MOVE');
    }

    const entitlement = await getUserEntitlement(ctx.db, user);

    const saved = await ctx.db.transaction(async tx => {
      const existingMove = await tx.query<{ id: string }>(
        `SELECT id FROM repertoire_moves WHERE repertoire_id = $1 AND from_fen = $2 AND uci = $3`,
        [repertoireId, played.fromFen, played.uci]
      );

      if (!existingMove.rows[0] && !entitlement.isPro) {
        const totalRes = await tx.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM repertoire_moves rm
           JOIN repertoires r ON r.id = rm.repertoire_id
           WHERE r.user_id = $1`,
          [user.id]
        );
        if ((totalRes.rows[0]?.cnt ?? 0) >= FREE_MAX_TOTAL_MOVES) {
          throw new HttpError(
            402,
            `Free tier allows up to ${FREE_MAX_TOTAL_MOVES} total repertoire moves. Upgrade to Overture Pro for unlimited lines.`,
            'LIMIT_EXCEEDED',
            { limit: FREE_MAX_TOTAL_MOVES }
          );
        }
      }

      const upserted = await tx.query<MoveRow>(
        `INSERT INTO repertoire_moves (
           repertoire_id, from_fen, uci, san, to_fen, priority, comment, nags, arrows_json
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::int[], $9::jsonb)
         ON CONFLICT (repertoire_id, from_fen, uci) DO UPDATE
           SET priority = EXCLUDED.priority,
               comment = COALESCE(EXCLUDED.comment, repertoire_moves.comment),
               nags = CASE WHEN cardinality(EXCLUDED.nags) > 0 THEN EXCLUDED.nags ELSE repertoire_moves.nags END,
               arrows_json = CASE WHEN jsonb_array_length(EXCLUDED.arrows_json) > 0 THEN EXCLUDED.arrows_json ELSE repertoire_moves.arrows_json END,
               updated_at = NOW()
         RETURNING id, repertoire_id, from_fen, uci, san, to_fen, priority,
                   comment, nags, arrows_json, created_at, updated_at`,
        [
          repertoireId,
          played.fromFen,
          played.uci,
          played.san,
          played.toFen,
          body.priority,
          body.comment ?? null,
          body.nags ?? [],
          JSON.stringify(body.arrows ?? []),
        ]
      );

      await ensureSrsCardForPlayerMove(
        tx,
        user.id,
        repertoireId,
        rep.side,
        played.fromFen,
        played.uci
      );

      await tx.query(`UPDATE repertoires SET updated_at = NOW() WHERE id = $1`, [repertoireId]);

      return upserted.rows[0]!;
    });

    return c.json({ move: mapMoveRow(saved) }, 201);
  });

  app.patch('/api/v1/repertoires/:id/moves/:moveId', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const moveId = c.req.param('moveId');
    const body = patchMoveSchema.parse(await c.req.json());
    await loadOwnedRepertoire(ctx.db, user.id, repertoireId);

    const hasComment = body.comment !== undefined;
    const updated = await ctx.db.query<MoveRow>(
      `UPDATE repertoire_moves
       SET priority = COALESCE($1, priority),
           comment = CASE WHEN $2::boolean THEN $3 ELSE comment END,
           nags = COALESCE($4::int[], nags),
           arrows_json = COALESCE($5::jsonb, arrows_json),
           updated_at = NOW()
       WHERE id = $6 AND repertoire_id = $7
       RETURNING id, repertoire_id, from_fen, uci, san, to_fen, priority,
                 comment, nags, arrows_json, created_at, updated_at`,
      [
        body.priority ?? null,
        hasComment,
        body.comment ?? null,
        body.nags ?? null,
        body.arrows ? JSON.stringify(body.arrows) : null,
        moveId,
        repertoireId,
      ]
    );

    const row = updated.rows[0];
    if (!row) {
      throw new HttpError(404, 'Repertoire move not found.', 'MOVE_NOT_FOUND');
    }

    await ctx.db.query(`UPDATE repertoires SET updated_at = NOW() WHERE id = $1`, [repertoireId]);
    return c.json({ move: mapMoveRow(row) });
  });

  app.delete('/api/v1/repertoires/:id/moves/:moveId', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const moveId = c.req.param('moveId');
    await loadOwnedRepertoire(ctx.db, user.id, repertoireId);

    await ctx.db.transaction(async tx => {
      const deleted = await tx.query<{ from_fen: string; uci: string }>(
        `DELETE FROM repertoire_moves
         WHERE id = $1 AND repertoire_id = $2
         RETURNING from_fen, uci`,
        [moveId, repertoireId]
      );
      const edge = deleted.rows[0];
      if (!edge) {
        throw new HttpError(404, 'Repertoire move not found.', 'MOVE_NOT_FOUND');
      }

      await tx.query(
        `DELETE FROM srs_cards
         WHERE user_id = $1 AND repertoire_id = $2 AND from_fen = $3 AND uci = $4`,
        [user.id, repertoireId, edge.from_fen, edge.uci]
      );
      await tx.query(`UPDATE repertoires SET updated_at = NOW() WHERE id = $1`, [repertoireId]);
    });

    return c.json({ ok: true, id: moveId });
  });

  app.post('/api/v1/repertoires/:id/import-pgn', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const body = importPgnSchema.parse(await c.req.json());
    const rep = await loadOwnedRepertoire(ctx.db, user.id, repertoireId);

    const parsed = parsePgnToEdges(body.pgn, repertoireId);
    if (parsed.moves.length === 0) {
      throw new HttpError(400, 'No legal moves were found in the supplied PGN.', 'EMPTY_PGN', {
        warnings: parsed.warnings,
      });
    }

    const entitlement = await getUserEntitlement(ctx.db, user);

    const importResult = await ctx.db.transaction(async tx => {
      const existingRes = await tx.query<{ from_fen: string; uci: string }>(
        `SELECT from_fen, uci FROM repertoire_moves WHERE repertoire_id = $1`,
        [repertoireId]
      );
      const existingKeys = new Set(existingRes.rows.map(r => `${r.from_fen}|${r.uci}`));
      const newEdges = parsed.moves.filter(edge => !existingKeys.has(`${edge.fromFen}|${edge.uci}`));

      if (!entitlement.isPro && newEdges.length > 0) {
        const totalRes = await tx.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM repertoire_moves rm
           JOIN repertoires r ON r.id = rm.repertoire_id
           WHERE r.user_id = $1`,
          [user.id]
        );
        const currentTotal = totalRes.rows[0]?.cnt ?? 0;
        if (currentTotal + newEdges.length > FREE_MAX_TOTAL_MOVES) {
          throw new HttpError(
            402,
            `Importing ${newEdges.length} new moves would exceed the Free tier cap of ${FREE_MAX_TOTAL_MOVES} total moves.`,
            'LIMIT_EXCEEDED',
            {
              limit: FREE_MAX_TOTAL_MOVES,
              currentTotal,
              attemptedNewMoves: newEdges.length,
            }
          );
        }
      }

      for (const edge of parsed.moves) {
        await tx.query(
          `INSERT INTO repertoire_moves (
             repertoire_id, from_fen, uci, san, to_fen, priority, comment, nags, arrows_json
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::int[], $9::jsonb)
           ON CONFLICT (repertoire_id, from_fen, uci) DO UPDATE
             SET comment = COALESCE(EXCLUDED.comment, repertoire_moves.comment),
                 nags = CASE WHEN cardinality(EXCLUDED.nags) > 0 THEN EXCLUDED.nags ELSE repertoire_moves.nags END,
                 updated_at = NOW()`,
          [
            repertoireId,
            edge.fromFen,
            edge.uci,
            edge.san,
            edge.toFen,
            edge.priority,
            edge.comment ?? null,
            edge.nags ?? [],
            JSON.stringify(edge.arrows ?? []),
          ]
        );

        await ensureSrsCardForPlayerMove(
          tx,
          user.id,
          repertoireId,
          rep.side,
          edge.fromFen,
          edge.uci
        );
      }

      let chapterRow: ChapterRow | null = null;
      if (body.chapterName) {
        const entry = computePgnEntryPosition(parsed.startFen, parsed.moves);
        const chRes = await tx.query<ChapterRow>(
          `INSERT INTO repertoire_chapters (
             repertoire_id, name, entry_fen, entry_ply, entry_moves_uci, entry_pgn
           )
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)
           RETURNING id, repertoire_id, name, entry_fen, entry_ply, entry_moves_uci,
                     entry_pgn, sort_order, created_at, updated_at`,
          [
            repertoireId,
            body.chapterName,
            entry.entryFen,
            entry.entryPly,
            JSON.stringify(entry.entryMovesUci),
            body.pgn.slice(0, 4000),
          ]
        );
        chapterRow = chRes.rows[0] ?? null;
      }

      await tx.query(`UPDATE repertoires SET updated_at = NOW() WHERE id = $1`, [repertoireId]);

      return {
        importedMoves: parsed.moves.length,
        newMoves: newEdges.length,
        chapter: chapterRow ? mapChapterRow(chapterRow) : null,
      };
    });

    const bundle = await loadRepertoireGraphBundle(ctx.db, user.id, repertoireId);

    return c.json({
      importedMoves: importResult.importedMoves,
      newMoves: importResult.newMoves,
      warnings: parsed.warnings,
      chapter: importResult.chapter,
      metrics: bundle.graph.computeMetrics(bundle.cards),
    });
  });

  app.get('/api/v1/repertoires/:id/export-pgn', auth, async c => {
    const user = c.get('user');
    const repertoireId = c.req.param('id');
    const chapterId = c.req.query('chapterId');
    const bundle = await loadRepertoireGraphBundle(ctx.db, user.id, repertoireId);

    let entryFen = bundle.graph.startFen;
    let eventName = bundle.repertoire.name;
    if (chapterId) {
      const ch = bundle.chapters.find(item => item.id === chapterId);
      if (!ch) {
        throw new HttpError(404, 'Chapter not found.', 'CHAPTER_NOT_FOUND');
      }
      entryFen = ch.entryFen;
      eventName = `${bundle.repertoire.name} — ${ch.name}`;
    }

    const pgn = exportGraphToPgn(bundle.graph, { event: eventName, entryFen });

    if (c.req.query('format') === 'json') {
      return c.json({ pgn, event: eventName, entryFen });
    }

    const safeFileName = bundle.repertoire.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'repertoire';

    return new Response(pgn, {
      status: 200,
      headers: {
        'content-type': 'application/x-chess-pgn; charset=utf-8',
        'content-disposition': `attachment; filename="${safeFileName}.pgn"`,
      },
    });
  });

  return app;
}
