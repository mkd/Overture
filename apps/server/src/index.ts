import { createApp } from './app';
import { loadConfig } from './config';
import { createPostgresClient } from './db/client';
import { consolidateUnifiedSideRepertoires } from './db/consolidate';
import { runMigrationsWithRetry } from './db/migrate';
import { HyperionPool } from './engine/hyperion-pool';

async function main() {
  const config = loadConfig();
  const db = createPostgresClient(config.databaseUrl);

  console.log('[overture-server] Running PostgreSQL migrations...');
  const applied = await runMigrationsWithRetry(db);
  if (applied.length > 0) {
    console.log(`[overture-server] Applied migrations: ${applied.join(', ')}`);
  }
  await consolidateUnifiedSideRepertoires(db);

  const hyperion = new HyperionPool({
    binPath: config.hyperionBin,
    maxWorkers: config.hyperionMaxWorkers,
    threads: config.hyperionThreads,
    hashMb: config.hyperionHashMb,
    maxQueue: config.hyperionMaxQueue,
    timeoutMs: config.hyperionTimeoutMs,
    syzygyPath: config.hyperionSyzygyPath,
  });

  const engineStatus = await hyperion.probe();
  console.log(
    `[overture-server] Hyperion probe: available=${engineStatus.available} version="${engineStatus.version}" (maxWorkers=${engineStatus.maxWorkers}, threads=${config.hyperionThreads}, hash=${config.hyperionHashMb}MB)`
  );

  const app = createApp({ config, db, hyperion });
  const server = Bun.serve({
    port: config.port,
    fetch: app.fetch,
  });

  console.log(`[overture-server] Listening on :${server.port} (sha=${config.gitSha})`);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[overture-server] Received ${signal}, shutting down cleanly...`);
    server.stop(true);
    await hyperion.shutdown();
    await db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main().catch(err => {
  console.error('[overture-server] Fatal startup error:', err);
  process.exit(1);
});
