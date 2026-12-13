import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DbClient } from './client';

const MIGRATIONS_DIR = join(import.meta.dir, 'migrations');

export async function runMigrations(db: DbClient): Promise<string[]> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const appliedRes = await db.query<{ version: string }>(
    `SELECT version FROM schema_migrations ORDER BY version ASC`
  );
  const applied = new Set(appliedRes.rows.map(row => row.version));

  const files = readdirSync(MIGRATIONS_DIR)
    .filter(name => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');

    await db.transaction(async tx => {
      await tx.query(sql);
      await tx.query(`INSERT INTO schema_migrations (version) VALUES ($1)`, [file]);
    });

    newlyApplied.push(file);
  }

  return newlyApplied;
}

export async function runMigrationsWithRetry(
  db: DbClient,
  maxAttempts = 10,
  delayMs = 1500
): Promise<string[]> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await runMigrations(db);
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await Bun.sleep(delayMs);
      }
    }
  }
  throw lastError;
}
