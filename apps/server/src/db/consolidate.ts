import { parsePgnToEdges, type Side } from '@overture/core';
import type { DbClient } from './client';
import { mapMoveRow, type MoveRow, type RepertoireRow, type SrsCardRow } from '../repertoires/routes';
import { computePgnEntryPosition } from '../repertoires/tabiya';

const CONSOLIDATION_MIGRATION_VERSION = '004_unified_side_repertoires';

function repairLegacyStarterPgn(pgn: string): string {
  if (pgn.includes('6. Be3 e5') && pgn.includes('(6. Bg5 ')) {
    const idx = pgn.indexOf('(6. Bg5 ');
    const tail = pgn.slice(idx).replace(/\*\s*$/, '').trim();
    const head = pgn.slice(0, idx).replace('6. Be3 e5', `6. Be3 ${tail}\n6... e5`).trim();
    return `${head} *`;
  }
  if (pgn.includes('3. Bc4 Bc5 4. c3') && pgn.includes('(3... Nf6 ')) {
    const idx = pgn.indexOf('(3... Nf6 ');
    const tail = pgn.slice(idx).replace(/\*\s*$/, '').trim();
    const head = pgn.slice(0, idx).replace('3. Bc4 Bc5', `3. Bc4 Bc5 ${tail}`).trim();
    return `${head} *`;
  }
  if (pgn.includes('4. Bg5 Be7 5. e3') && pgn.includes('(4. cxd5 ')) {
    const idx = pgn.indexOf('(4. cxd5 ');
    const tail = pgn.slice(idx).replace(/\*\s*$/, '').trim();
    const head = pgn.slice(0, idx).replace('4. Bg5 Be7', `4. Bg5 ${tail}\n4... Be7`).trim();
    return `${head} *`;
  }
  return pgn;
}

/**
 * Idempotent one-time consolidation merging multiple same-side repertoires per
 * user into a single unified White Repertoire and Black Repertoire tree, while
 * preserving every move, review log, and FSRS card state and backfilling PGN
 * chapter tabiya entry positions.
 */
export async function consolidateUnifiedSideRepertoires(db: DbClient): Promise<void> {
  const check = await db.query<{ version: string }>(
    `SELECT version FROM schema_migrations WHERE version = $1`,
    [CONSOLIDATION_MIGRATION_VERSION]
  );
  if (check.rows.length > 0) {
    return;
  }

  let mergedRepertoires = 0;
  let backfilledChapters = 0;

  await db.transaction(async tx => {
    const duplicateGroups = await tx.query<{ user_id: string; side: Side }>(
      `SELECT user_id, side
       FROM repertoires
       GROUP BY user_id, side
       HAVING COUNT(*) > 1`
    );

    for (const group of duplicateGroups.rows) {
      const repsRes = await tx.query<RepertoireRow>(
        `SELECT id, user_id, name, side, start_fen, created_at, updated_at
         FROM repertoires
         WHERE user_id = $1 AND side = $2
         ORDER BY (
           CASE
             WHEN name = CASE WHEN side = 'white' THEN 'White Repertoire' ELSE 'Black Repertoire' END
             THEN 0
             ELSE 1
           END
         ) ASC, created_at ASC`,
        [group.user_id, group.side]
      );

      const target = repsRes.rows[0];
      if (!target) continue;

      for (const src of repsRes.rows.slice(1)) {
        const srcMovesRes = await tx.query<MoveRow>(
          `SELECT id, repertoire_id, from_fen, uci, san, to_fen, priority,
                  comment, nags, arrows_json, created_at, updated_at
           FROM repertoire_moves
           WHERE repertoire_id = $1`,
          [src.id]
        );

        for (const m of srcMovesRes.rows) {
          const arrowsJson =
            typeof m.arrows_json === 'string'
              ? m.arrows_json
              : JSON.stringify(m.arrows_json ?? []);
          await tx.query(
            `INSERT INTO repertoire_moves (
               repertoire_id, from_fen, uci, san, to_fen, priority, comment, nags, arrows_json
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8::int[], $9::jsonb)
             ON CONFLICT (repertoire_id, from_fen, uci) DO UPDATE
               SET comment = COALESCE(repertoire_moves.comment, EXCLUDED.comment),
                   nags = CASE
                     WHEN cardinality(repertoire_moves.nags) > 0 THEN repertoire_moves.nags
                     ELSE EXCLUDED.nags
                   END,
                   arrows_json = CASE
                     WHEN jsonb_array_length(repertoire_moves.arrows_json) > 0 THEN repertoire_moves.arrows_json
                     ELSE EXCLUDED.arrows_json
                   END,
                   updated_at = NOW()`,
            [
              target.id,
              m.from_fen,
              m.uci,
              m.san,
              m.to_fen,
              m.priority,
              m.comment ?? null,
              m.nags ?? [],
              arrowsJson,
            ]
          );
        }

        const srcCardsRes = await tx.query<SrsCardRow>(
          `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
                  elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
                  due_at, last_reviewed_at, created_at, updated_at
           FROM srs_cards
           WHERE user_id = $1 AND repertoire_id = $2`,
          [group.user_id, src.id]
        );

        for (const srcCard of srcCardsRes.rows) {
          const existingRes = await tx.query<SrsCardRow>(
            `SELECT id, user_id, repertoire_id, from_fen, uci, stability, difficulty,
                    elapsed_days, scheduled_days, reps, lapses, learning_steps, state,
                    due_at, last_reviewed_at, created_at, updated_at
             FROM srs_cards
             WHERE user_id = $1 AND repertoire_id = $2 AND from_fen = $3 AND uci = $4`,
            [group.user_id, target.id, srcCard.from_fen, srcCard.uci]
          );
          const existing = existingRes.rows[0];
          if (!existing) {
            await tx.query(
              `UPDATE srs_cards SET repertoire_id = $1, updated_at = NOW() WHERE id = $2`,
              [target.id, srcCard.id]
            );
          } else {
            if (Number(srcCard.reps) > Number(existing.reps)) {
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
                     due_at = $9,
                     last_reviewed_at = $10,
                     updated_at = NOW()
                 WHERE id = $11`,
                [
                  srcCard.stability,
                  srcCard.difficulty,
                  srcCard.elapsed_days,
                  srcCard.scheduled_days,
                  srcCard.reps,
                  srcCard.lapses,
                  srcCard.learning_steps,
                  srcCard.state,
                  srcCard.due_at,
                  srcCard.last_reviewed_at,
                  existing.id,
                ]
              );
            }
            await tx.query(`UPDATE review_logs SET card_id = $1 WHERE card_id = $2`, [
              existing.id,
              srcCard.id,
            ]);
            await tx.query(`DELETE FROM srs_cards WHERE id = $1`, [srcCard.id]);
          }
        }

        const srcChaptersRes = await tx.query<{ id: string }>(
          `SELECT id FROM repertoire_chapters WHERE repertoire_id = $1`,
          [src.id]
        );
        if (srcChaptersRes.rows.length > 0) {
          await tx.query(
            `UPDATE repertoire_chapters
             SET repertoire_id = $1, updated_at = NOW()
             WHERE repertoire_id = $2`,
            [target.id, src.id]
          );
        } else if (srcMovesRes.rows.length > 0) {
          const entry = computePgnEntryPosition(
            src.start_fen,
            srcMovesRes.rows.map(mapMoveRow)
          );
          await tx.query(
            `INSERT INTO repertoire_chapters (
               repertoire_id, name, entry_fen, entry_ply, entry_moves_uci, entry_pgn
             )
             VALUES ($1, $2, $3, $4, $5::jsonb, '')`,
            [
              target.id,
              src.name,
              entry.entryFen,
              entry.entryPly,
              JSON.stringify(entry.entryMovesUci),
            ]
          );
        }

        await tx.query(`DELETE FROM repertoires WHERE id = $1`, [src.id]);
        await tx.query(`UPDATE repertoires SET updated_at = NOW() WHERE id = $1`, [target.id]);
        mergedRepertoires++;
      }
    }

    const chaptersToBackfill = await tx.query<{
      id: string;
      repertoire_id: string;
      entry_pgn: string;
    }>(
      `SELECT id, repertoire_id, entry_pgn
       FROM repertoire_chapters
       WHERE entry_ply = 0 AND entry_pgn <> ''`
    );

    for (const ch of chaptersToBackfill.rows) {
      const normalizedPgn = repairLegacyStarterPgn(ch.entry_pgn);
      const parsed = parsePgnToEdges(normalizedPgn, ch.repertoire_id);
      if (parsed.moves.length === 0) continue;
      const entry = computePgnEntryPosition(parsed.startFen, parsed.moves);
      if (entry.entryPly > 0) {
        await tx.query(
          `UPDATE repertoire_chapters
           SET entry_fen = $1,
               entry_ply = $2,
               entry_moves_uci = $3::jsonb,
               entry_pgn = $4,
               updated_at = NOW()
           WHERE id = $5`,
          [entry.entryFen, entry.entryPly, JSON.stringify(entry.entryMovesUci), normalizedPgn, ch.id]
        );
        backfilledChapters++;
      }
    }

    await tx.query(`INSERT INTO schema_migrations (version) VALUES ($1)`, [
      CONSOLIDATION_MIGRATION_VERSION,
    ]);
  });

  if (mergedRepertoires > 0 || backfilledChapters > 0) {
    console.log(
      `[overture-server] Consolidated ${mergedRepertoires} repertoire(s) into unified side trees and backfilled ${backfilledChapters} opening chapter(s).`
    );
  }
}
