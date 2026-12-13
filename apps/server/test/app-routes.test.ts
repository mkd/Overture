import { START_CANONICAL_FEN } from '@overture/core';
import { describe, expect, test } from 'bun:test';
import { createApp } from '../src/app';
import { signAccessToken } from '../src/auth/crypto';
import { loadConfig } from '../src/config';
import type { EngineAnalysisResult, HyperionEngine, UserRow } from '../src/context';
import type { DbClient, DbQueryResult } from '../src/db/client';

function createMockContext(options?: {
  dbUp?: boolean;
  cachedRow?: Record<string, unknown> | null;
  role?: 'user' | 'admin';
  hasProSub?: boolean;
  creditsBalance?: number;
  googleClientId?: string;
  googleClientSecret?: string;
}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    JWT_SECRET: 'test-jwt-secret',
    ADMIN_EMAIL: 'admin@overture.test',
    GOOGLE_CLIENT_ID: options?.googleClientId,
    GOOGLE_CLIENT_SECRET: options?.googleClientSecret,
  });

  const users = new Map<string, UserRow>();
  users.set('11111111-1111-4111-8111-111111111111', {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'player@overture.test',
    password_hash: null,
    display_name: 'Club Player',
    role: options?.role ?? 'user',
    preferred_session_minutes: 10,
    theme_pref: 'dark',
    board_preset: 'walnut',
    piece_style: 'classic',
    created_at: '2026-12-12T00:00:00.000Z',
    updated_at: '2026-12-12T00:00:00.000Z',
  });

  let analyzeCalls = 0;
  let quickUsageCount = 0;
  let creditsBalance = options?.creditsBalance ?? 0;

  const db: DbClient = {
    async query<T>(sql: string, params: readonly unknown[] = []): Promise<DbQueryResult<T>> {
      if (sql.trimStart().startsWith('DELETE FROM users WHERE id = $1')) {
        const id = String(params[0]);
        users.delete(id);
        return { rows: [], rowCount: 1 };
      }
      if (sql.trimStart().startsWith('UPDATE users') && sql.includes('piece_style')) {
        const id = String(params[5]);
        const existing = users.get(id);
        if (!existing) return { rows: [], rowCount: 0 };
        const updated: UserRow = {
          ...existing,
          display_name: (params[0] as string | null) ?? existing.display_name,
          preferred_session_minutes:
            (params[1] as 5 | 10 | 15 | null) ?? existing.preferred_session_minutes,
          theme_pref: (params[2] as UserRow['theme_pref'] | null) ?? existing.theme_pref,
          board_preset: (params[3] as UserRow['board_preset'] | null) ?? existing.board_preset,
          piece_style: (params[4] as UserRow['piece_style'] | null) ?? existing.piece_style,
        };
        users.set(id, updated);
        return { rows: [updated as T], rowCount: 1 };
      }
      if (sql.trimStart().startsWith('SELECT') && sql.includes('FROM users') && sql.includes('WHERE id = $1')) {
        const user = users.get(String(params[0]));
        return { rows: user ? ([user] as T[]) : [], rowCount: user ? 1 : 0 };
      }
      if (sql.includes('FROM entitlements')) {
        if (options?.hasProSub) {
          return {
            rows: [
              {
                id: 'ent-pro-1',
                user_id: '11111111-1111-4111-8111-111111111111',
                tier: 'pro',
                source: 'stripe',
                status: 'active',
                current_period_end: '2028-01-01T00:00:00.000Z',
                external_customer_id: 'cus_1',
                external_subscription_id: 'sub_1',
              } as T,
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM credit_ledger')) {
        return { rows: [{ balance: creditsBalance } as T], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO credit_ledger')) {
        const delta =
          params.length >= 2 && typeof params[1] === 'number'
            ? params[1]
            : sql.includes(', -1,')
              ? -1
              : 1;
        creditsBalance += delta;
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM daily_analysis_usage') && sql.startsWith('SELECT')) {
        return { rows: [{ quick_uncached_count: quickUsageCount } as T], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO daily_analysis_usage')) {
        if (quickUsageCount >= 10) {
          return { rows: [], rowCount: 0 };
        }
        quickUsageCount++;
        return { rows: [{ quick_uncached_count: quickUsageCount } as T], rowCount: 1 };
      }
      if (sql.includes('FROM analysis_cache')) {
        return {
          rows: options?.cachedRow ? ([options.cachedRow] as T[]) : [],
          rowCount: options?.cachedRow ? 1 : 0,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) {
      return fn(this);
    },
    async ping() {
      return options?.dbUp ?? true;
    },
    async close() {},
  };

  const hyperion: HyperionEngine = {
    async probe() {
      return this.getStatus();
    },
    async analyze(params): Promise<EngineAnalysisResult> {
      analyzeCalls++;
      const partial: EngineAnalysisResult = {
        canonicalFen: params.canonicalFen,
        engineVersion: 'Hyperion 1.4',
        depth: Math.max(8, params.depth - 4),
        multipv: params.multipv,
        bestMoveUci: 'e2e4',
        bestMoveSan: 'e4',
        wdlWhite: { win: 56, draw: 938, loss: 6 },
        lines: [
          {
            multipv: 1,
            depth: Math.max(8, params.depth - 4),
            seldepth: params.depth,
            scoreWhiteCp: 29,
            scoreWhiteMate: null,
            scoreSideCp: 29,
            scoreSideMate: null,
            wdlWhite: { win: 56, draw: 938, loss: 6 },
            wdlSide: { win: 56, draw: 938, loss: 6 },
            nodes: 50000,
            nps: 1200000,
            timeMs: 42,
            pvUci: ['e2e4', 'e7e5'],
            pvSan: ['e4', 'e5'],
          },
        ],
      };
      params.onProgress?.(partial);
      return {
        ...partial,
        depth: params.depth,
        lines: partial.lines.map(l => ({ ...l, depth: params.depth })),
      };
    },
    getStatus() {
      return {
        available: true,
        version: 'Hyperion 1.4',
        maxWorkers: 2,
        activeWorkers: 1,
        busyWorkers: 0,
        queuedJobs: 0,
      };
    },
    async shutdown() {},
  };

  const app = createApp({ config, db, hyperion });
  const token = signAccessToken(
    {
      sub: '11111111-1111-4111-8111-111111111111',
      email: 'player@overture.test',
      role: options?.role ?? 'user',
    },
    config.jwtSecret,
    900
  );

  return { app, token, getAnalyzeCalls: () => analyzeCalls };
}

describe('Overture Hono HTTP routes', () => {
  test('serves health on /api/v1/health and /overture/api/v1/health, plus landing page', async () => {
    const { app } = createMockContext({ dbUp: true });

    const resDirect = await app.request('/api/v1/health');
    expect(resDirect.status).toBe(200);
    const bodyDirect = (await resDirect.json()) as {
      ok: boolean;
      database: string;
      hyperion: { available: boolean; version: string };
      features: { googleAuth: boolean; stripe: boolean; smtp: boolean; lichessToken?: boolean };
    };
    expect(bodyDirect.ok).toBe(true);
    expect(bodyDirect.database).toBe('ok');
    expect(bodyDirect.hyperion.version).toBe('Hyperion 1.4');
    expect(bodyDirect.features).toEqual({
      googleAuth: false,
      stripe: false,
      smtp: false,
      lichessToken: false,
    });
    expect(resDirect.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(resDirect.headers.get('X-Frame-Options')).toBe('DENY');

    const resPrefixed = await app.request('/overture/api/v1/health');
    expect(resPrefixed.status).toBe(200);

    const resUnknownApi = await app.request('/api/v1/does-not-exist');
    expect(resUnknownApi.status).toBe(404);
    const unknownBody = (await resUnknownApi.json()) as { code: string };
    expect(unknownBody.code).toBe('NOT_FOUND');

    const resHome = await app.request('/');
    expect(resHome.status).toBe(200);
    const html = await resHome.text();
    expect(html).toContain('Overture');
    expect(html).toMatch(/Quiet Mastery|\/overture\/assets\//);
  });

  test('returns 503 on health when database is unreachable', async () => {
    const { app } = createMockContext({ dbUp: false });
    const res = await app.request('/api/v1/health');
    expect(res.status).toBe(503);
  });

  test('enforces auth guards and Zod validation', async () => {
    const { app, token } = createMockContext();

    const unauth = await app.request('/api/v1/account');
    expect(unauth.status).toBe(401);

    const badRegister = await app.request('/overture/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: 'short' }),
    });
    expect(badRegister.status).toBe(400);
    const errJson = (await badRegister.json()) as { code: string };
    expect(errJson.code).toBe('VALIDATION_ERROR');

    const authed = await app.request('/api/v1/account', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(authed.status).toBe(200);
  });

  test('handles cache hits vs cache misses on /api/v1/analysis/hyperion', async () => {
    const cachedCtx = createMockContext({
      cachedRow: {
        canonical_fen: START_CANONICAL_FEN,
        depth: 16,
        multipv: 2,
        engine_version: 'Hyperion 1.4',
        lines_json: [
          {
            multipv: 1,
            depth: 16,
            seldepth: 20,
            scoreWhiteCp: 31,
            scoreWhiteMate: null,
            scoreSideCp: 31,
            scoreSideMate: null,
            wdlWhite: { win: 60, draw: 935, loss: 5 },
            wdlSide: { win: 60, draw: 935, loss: 5 },
            nodes: 120000,
            nps: 1300000,
            timeMs: 90,
            pvUci: ['e2e4'],
            pvSan: ['e4'],
          },
          {
            multipv: 2,
            depth: 16,
            seldepth: 19,
            scoreWhiteCp: 22,
            scoreWhiteMate: null,
            scoreSideCp: 22,
            scoreSideMate: null,
            wdlWhite: { win: 42, draw: 950, loss: 8 },
            wdlSide: { win: 42, draw: 950, loss: 8 },
            nodes: 120000,
            nps: 1300000,
            timeMs: 90,
            pvUci: ['d2d4'],
            pvSan: ['d4'],
          },
        ],
        wdl_json: { win: 60, draw: 935, loss: 5 },
      },
    });

    const cachedRes = await cachedCtx.app.request('/api/v1/analysis/hyperion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cachedCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, mode: 'quick', depth: 16 }),
    });
    expect(cachedRes.status).toBe(200);
    const cachedBody = (await cachedRes.json()) as {
      cached: boolean;
      bestMoveSan: string;
      lines: unknown[];
    };
    expect(cachedBody.cached).toBe(true);
    expect(cachedBody.bestMoveSan).toBe('e4');
    expect(cachedBody.lines).toHaveLength(1);
    expect(cachedCtx.getAnalyzeCalls()).toBe(0);

    const missCtx = createMockContext({ cachedRow: null });
    const missRes = await missCtx.app.request('/api/v1/analysis/hyperion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${missCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, mode: 'quick', depth: 14 }),
    });
    expect(missRes.status).toBe(200);
    const missBody = (await missRes.json()) as { cached: boolean; bestMoveSan: string };
    expect(missBody.cached).toBe(false);
    expect(missBody.bestMoveSan).toBe('e4');
    expect(missCtx.getAnalyzeCalls()).toBe(1);
  });

  test('purges user on DELETE /api/v1/account and rejects subsequent requests', async () => {
    const { app, token } = createMockContext();

    const delRes = await app.request('/api/v1/account', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as { ok: boolean; deletedUserId: string };
    expect(delBody.ok).toBe(true);
    expect(delBody.deletedUserId).toBe('11111111-1111-4111-8111-111111111111');

    const afterRes = await app.request('/api/v1/account', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(afterRes.status).toBe(401);
  });

  test('serves legal pages and validates avatar uploads', async () => {
    const { app, token } = createMockContext();

    const privRes = await app.request('/overture/privacy');
    expect(privRes.status).toBe(200);
    expect(await privRes.text()).toContain('Overture Privacy Policy');

    const termsRes = await app.request('/overture/terms');
    expect(termsRes.status).toBe(200);
    expect(await termsRes.text()).toContain('Overture Terms of Service');

    const badMimeRes = await app.request('/api/v1/account/avatar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }),
    });
    expect(badMimeRes.status).toBe(400);

    const fakePngRes = await app.request('/api/v1/account/avatar', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ dataUrl: 'data:image/png;base64,SGVsbG8gd29ybGQhSGVsbG8gd29ybGQh' }),
    });
    expect(fakePngRes.status).toBe(400);
  });

  test('enforces depth 20 Free, 22-40 Pro, >40 credit microtransactions, SSE stream, and piece styles', async () => {
    // Free user: depth 20 ok, depth 22 rejected without credits
    const freeCtx = createMockContext({ creditsBalance: 0 });
    const d20Res = await freeCtx.app.request('/api/v1/analysis/hyperion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freeCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, depth: 20 }),
    });
    expect(d20Res.status).toBe(200);

    const d22FreeRes = await freeCtx.app.request('/api/v1/analysis/hyperion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${freeCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, depth: 22 }),
    });
    expect(d22FreeRes.status).toBe(402);

    // Pro user: depth 35 ok, depth 44 requires credit (1 credit deducted)
    const proCtx = createMockContext({ hasProSub: true, creditsBalance: 1 });
    const d35Res = await proCtx.app.request('/api/v1/analysis/hyperion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${proCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, depth: 35 }),
    });
    expect(d35Res.status).toBe(200);

    const d44First = await proCtx.app.request('/api/v1/analysis/hyperion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${proCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, depth: 44 }),
    });
    expect(d44First.status).toBe(200);
    expect(((await d44First.json()) as { creditConsumed: boolean }).creditConsumed).toBe(true);

    const d44Second = await proCtx.app.request('/api/v1/analysis/hyperion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${proCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, depth: 44 }),
    });
    expect(d44Second.status).toBe(402);

    // Lifetime admin: depth 48 ok with 0 credits, plus SSE progress/result stream & pieceStyle patch
    const adminCtx = createMockContext({ role: 'admin', creditsBalance: 0 });
    const streamRes = await adminCtx.app.request('/api/v1/analysis/hyperion/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminCtx.token}`,
      },
      body: JSON.stringify({ fen: START_CANONICAL_FEN, depth: 48 }),
    });
    expect(streamRes.status).toBe(200);
    const sseBody = await streamRes.text();
    expect(sseBody).toContain('event: progress');
    expect(sseBody).toContain('event: result');

    const patchRes = await adminCtx.app.request('/api/v1/account', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminCtx.token}`,
      },
      body: JSON.stringify({
        themePref: 'midnight',
        boardPreset: 'tournament',
        pieceStyle: 'neo',
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      user: { themePref: string; boardPreset: string; pieceStyle: string };
    };
    expect(patchJson.user.themePref).toBe('midnight');
    expect(patchJson.user.boardPreset).toBe('tournament');
    expect(patchJson.user.pieceStyle).toBe('neo');
  });

  test('supports iOS Google OAuth start state and rejects invalid mobile exchange tickets', async () => {
    const { app } = createMockContext({
      googleClientId: 'test-google-client-id',
      googleClientSecret: 'test-google-client-secret',
    });

    const startRes = await app.request('/api/v1/auth/google/start?client=ios');
    expect(startRes.status).toBe(302);
    const location = startRes.headers.get('location') ?? '';
    expect(location).toContain('https://accounts.google.com/o/oauth2/v2/auth');
    const url = new URL(location);
    const state = url.searchParams.get('state') ?? '';
    expect(state.length).toBeGreaterThan(20);
    const payloadJson = JSON.parse(
      Buffer.from(state.split('.')[0]!, 'base64url').toString('utf8')
    ) as { client?: string; nonce?: string };
    expect(payloadJson.client).toBe('ios');
    expect(startRes.headers.get('set-cookie')).toContain('ov_oauth_nonce=');

    const badExchange = await app.request('/api/v1/auth/mobile/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ticket: 'invalid_ticket_value_1234567890' }),
    });
    expect(badExchange.status).toBe(401);
    const badBody = (await badExchange.json()) as { code: string };
    expect(badBody.code).toBe('INVALID_MOBILE_TICKET');
  });
});
