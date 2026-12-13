import { START_CANONICAL_FEN, toCanonicalFen, toFullFen } from '@overture/core';
import { Hono } from 'hono';
import { HttpError, type ServerContext } from '../context';

interface CacheEntry {
  expiresAt: number;
  data: unknown;
}

const LICHESS_CACHE_TTL_MS = 6 * 60 * 60_000;
const LICHESS_CACHE_MAX = 4000;
const explorerCache = new Map<string, CacheEntry>();
const inflightExplorer = new Map<string, Promise<unknown>>();

function cacheGet(key: string): unknown | null {
  const entry = explorerCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    explorerCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  explorerCache.delete(key);
  explorerCache.set(key, entry);
  return entry.data;
}

function cacheSet(key: string, data: unknown): void {
  if (explorerCache.size >= LICHESS_CACHE_MAX) {
    const oldestKey = explorerCache.keys().next().value;
    if (oldestKey !== undefined) {
      explorerCache.delete(oldestKey);
    }
  }
  explorerCache.set(key, {
    expiresAt: Date.now() + LICHESS_CACHE_TTL_MS,
    data,
  });
}

export function createLichessRoutes(ctx: ServerContext): Hono {
  const app = new Hono();

  app.get('/api/v1/explorer/lichess', async c => {
    const rawFen = c.req.query('fen')?.trim() || START_CANONICAL_FEN;
    let canonicalFen: string;
    try {
      canonicalFen = toCanonicalFen(rawFen);
    } catch {
      throw new HttpError(400, 'Invalid FEN parameter.', 'INVALID_FEN');
    }

    const source = c.req.query('source') === 'lichess' ? 'lichess' : 'masters';
    const topGamesRaw = Number.parseInt(c.req.query('topGames') || '4', 10);
    const topGames = Number.isFinite(topGamesRaw) ? Math.max(0, Math.min(8, topGamesRaw)) : 4;
    const ratings = c.req.query('ratings')?.trim() || '2000,2200,2500';
    const speeds = c.req.query('speeds')?.trim() || 'blitz,rapid,classical';

    const upstream = new URL(`https://explorer.lichess.ovh/${source}`);
    upstream.searchParams.set('fen', toFullFen(canonicalFen));
    upstream.searchParams.set('topGames', String(topGames));
    if (source === 'lichess') {
      upstream.searchParams.set('ratings', ratings);
      upstream.searchParams.set('speeds', speeds);
    }

    const cacheKey = upstream.toString();
    const cached = cacheGet(cacheKey);
    if (cached !== null) {
      return c.json({
        source,
        canonicalFen,
        cached: true,
        data: cached,
      });
    }

    let pending = inflightExplorer.get(cacheKey);
    if (!pending) {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'Overture/0.1 (https://cmc-growth.com/overture/)',
      };
      if (ctx.config.lichessApiToken) {
        headers.Authorization = `Bearer ${ctx.config.lichessApiToken}`;
      }

      pending = (async () => {
        let res: Response;
        try {
          res = await fetch(cacheKey, {
            headers,
            signal: AbortSignal.timeout(8000),
          });
        } catch {
          throw new HttpError(502, 'Failed to reach Lichess Opening Explorer.', 'LICHESS_UNREACHABLE');
        }

        if (res.status === 429) {
          throw new HttpError(
            429,
            'Lichess Opening Explorer rate limit reached.',
            'LICHESS_RATE_LIMITED'
          );
        }
        if (!res.ok) {
          throw new HttpError(
            502,
            `Lichess Opening Explorer returned HTTP ${res.status}.`,
            'LICHESS_UPSTREAM_ERROR'
          );
        }

        const json = (await res.json()) as unknown;
        cacheSet(cacheKey, json);
        return json;
      })().finally(() => {
        inflightExplorer.delete(cacheKey);
      });

      inflightExplorer.set(cacheKey, pending);
    }

    const data = await pending;

    return c.json({
      source,
      canonicalFen,
      cached: false,
      data,
    });
  });

  return app;
}
