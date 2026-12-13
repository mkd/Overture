import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  publicUrl: string;
  databaseUrl: string;
  jwtSecret: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  adminEmail: string;
  appleBundleId: string;
  appleClientIds: string[];
  googleClientId: string;
  googleClientSecret: string;
  googleClientIds: string[];
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  stripePriceProMonthly: string;
  stripePriceProYearly: string;
  stripePriceCredits50: string;
  hyperionBin: string;
  hyperionMaxWorkers: number;
  hyperionThreads: number;
  hyperionHashMb: number;
  hyperionMaxQueue: number;
  hyperionTimeoutMs: number;
  hyperionSyzygyPath: string;
  lichessApiToken: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  gitSha: string;
}

function parseCsvList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function resolveDefaultHyperionBin(): string {
  const containerDefault = '/opt/hyperion/hyperion';
  if (existsSync(containerDefault)) {
    return containerDefault;
  }
  const siblingDevPath = resolve(import.meta.dir, '../../../../hyperion/hyperion');
  if (existsSync(siblingDevPath)) {
    return siblingDevPath;
  }
  return containerDefault;
}

function resolveDatabaseUrl(env: Record<string, string | undefined>): string {
  const direct = env.DATABASE_URL?.trim();
  if (direct) return direct;

  const pgPass = env.POSTGRES_PASSWORD?.trim();
  if (pgPass) {
    const pgUser = encodeURIComponent(env.POSTGRES_USER?.trim() || 'overture');
    const pgHost = env.POSTGRES_HOST?.trim() || 'overture-db';
    const pgPort = env.POSTGRES_PORT?.trim() || '5432';
    const pgDb = encodeURIComponent(env.POSTGRES_DB?.trim() || 'overture');
    return `postgres://${pgUser}:${encodeURIComponent(pgPass)}@${pgHost}:${pgPort}/${pgDb}`;
  }

  return '';
}

function resolveGitSha(env: Record<string, string | undefined>): string {
  const fromEnv = env.GIT_SHA?.trim();
  if (fromEnv) return fromEnv;
  try {
    const res = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], {
      stdout: 'pipe',
      stderr: 'ignore',
    });
    if (res.exitCode === 0) {
      const sha = new TextDecoder().decode(res.stdout).trim();
      if (sha) return sha;
    }
  } catch {
    // ignore if git is unavailable inside container
  }
  return 'dev';
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV?.trim() || 'development';
  const jwtSecret = env.JWT_SECRET?.trim() || '';

  if (nodeEnv === 'production' && !jwtSecret) {
    throw new Error('JWT_SECRET environment variable must be configured in production.');
  }

  const appleBundleId = env.APPLE_BUNDLE_ID?.trim() || 'com.cmcgrowth.overture';
  const appleClientIds = Array.from(
    new Set([
      appleBundleId,
      ...(env.APPLE_CLIENT_ID?.trim() ? [env.APPLE_CLIENT_ID.trim()] : []),
      ...parseCsvList(env.APPLE_CLIENT_IDS),
    ])
  );

  const googleClientId = env.GOOGLE_CLIENT_ID?.trim() || '';
  const googleClientIds = Array.from(
    new Set([
      ...(googleClientId ? [googleClientId] : []),
      ...parseCsvList(env.GOOGLE_CLIENT_IDS),
    ])
  );

  return {
    port: clampInt(env.PORT, 3420, 1, 65535),
    nodeEnv,
    publicUrl: (env.PUBLIC_URL?.trim() || 'https://cmc-growth.com/overture').replace(/\/+$/, ''),
    databaseUrl: resolveDatabaseUrl(env),
    jwtSecret: jwtSecret || 'overture-dev-secret-do-not-use-in-prod',
    accessTokenTtlSeconds: clampInt(env.ACCESS_TOKEN_TTL_SECONDS, 900, 60, 86400),
    refreshTokenTtlDays: clampInt(env.REFRESH_TOKEN_TTL_DAYS, 30, 1, 365),
    adminEmail: (env.ADMIN_EMAIL?.trim() || 'claudiomkd@gmail.com').toLowerCase(),
    appleBundleId,
    appleClientIds,
    googleClientId,
    googleClientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || '',
    googleClientIds,
    stripeSecretKey: env.STRIPE_SECRET_KEY?.trim() || '',
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || '',
    stripePriceProMonthly: env.STRIPE_PRICE_PRO_MONTHLY?.trim() || '',
    stripePriceProYearly: env.STRIPE_PRICE_PRO_YEARLY?.trim() || '',
    stripePriceCredits50: env.STRIPE_PRICE_CREDITS_50?.trim() || '',
    hyperionBin: env.HYPERION_BIN?.trim() || resolveDefaultHyperionBin(),
    hyperionMaxWorkers: clampInt(env.HYPERION_MAX_WORKERS, 2, 1, 2),
    hyperionThreads: clampInt(env.HYPERION_THREADS, 1, 1, 2),
    hyperionHashMb: clampInt(env.HYPERION_HASH_MB, 128, 16, 256),
    hyperionMaxQueue: clampInt(env.HYPERION_MAX_QUEUE, 24, 1, 200),
    hyperionTimeoutMs: clampInt(env.HYPERION_TIMEOUT_MS, 65000, 1000, 120000),
    hyperionSyzygyPath: env.HYPERION_SYZYGY_PATH?.trim() || '',
    lichessApiToken: env.LICHESS_API_TOKEN?.trim() || '',
    smtpHost: env.SMTP_HOST?.trim() || '',
    smtpPort: clampInt(env.SMTP_PORT, 587, 1, 65535),
    smtpUser: env.SMTP_USER?.trim() || '',
    smtpPass: env.SMTP_PASS?.trim() || '',
    smtpFrom:
      env.SMTP_FROM?.trim() ||
      (env.SMTP_USER?.trim()
        ? `Overture <${env.SMTP_USER.trim()}>`
        : 'Overture <noreply@cmc-growth.com>'),
    gitSha: resolveGitSha(env),
  };
}
