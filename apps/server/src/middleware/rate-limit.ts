import type { Context, MiddlewareHandler } from 'hono';

interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  disabled?: boolean;
  keyFn?: (c: Context) => string;
}

const MAX_BUCKETS = 10_000;

export function extractClientIp(c: Context): string {
  const xff = c.req.header('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = c.req.header('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

export function createRateLimiter(opts: RateLimiterOptions): MiddlewareHandler {
  const buckets = new Map<string, RateBucket>();

  const pruneExpired = (now: number) => {
    for (const [k, b] of buckets) {
      if (b.resetAt <= now) {
        buckets.delete(k);
      }
    }
    while (buckets.size >= MAX_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest === undefined) break;
      buckets.delete(oldest);
    }
  };

  return async (c, next) => {
    if (opts.disabled) {
      await next();
      return;
    }

    const now = Date.now();
    if (buckets.size > MAX_BUCKETS / 2) {
      pruneExpired(now);
    }

    const identity = opts.keyFn ? opts.keyFn(c) : extractClientIp(c);
    const key = `${opts.keyPrefix}:${identity}`;
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      if (buckets.size >= MAX_BUCKETS) {
        pruneExpired(now);
      }
      bucket = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, bucket);
    }

    if (bucket.count >= opts.max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      c.header('Retry-After', String(retryAfterSec));
      c.header('X-RateLimit-Limit', String(opts.max));
      c.header('X-RateLimit-Remaining', '0');
      return c.json(
        {
          error: 'Too many requests. Please try again shortly.',
          code: 'RATE_LIMITED',
        },
        429
      );
    }

    bucket.count += 1;
    const remaining = Math.max(0, opts.max - bucket.count);
    c.header('X-RateLimit-Limit', String(opts.max));
    c.header('X-RateLimit-Remaining', String(remaining));

    await next();
  };
}
