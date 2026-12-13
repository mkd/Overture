import assert from 'node:assert/strict';

const BASE_URL = (process.env.OVERTURE_API_BASE || 'https://cmc-growth.com/overture/api/v1').replace(
  /\/+$/,
  ''
);

async function api<T = Record<string, unknown>>(
  path: string,
  options?: {
    method?: string;
    token?: string;
    body?: unknown;
    expectStatus?: number;
  }
): Promise<{ status: number; data: T; rawText: string }> {
  const headers: Record<string, string> = {};
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const rawText = await res.text();
  let data = {} as T;
  try {
    data = JSON.parse(rawText) as T;
  } catch {
    // non-JSON response (e.g., PGN export)
  }

  if (options?.expectStatus !== undefined) {
    assert.equal(
      res.status,
      options.expectStatus,
      `Expected HTTP ${options.expectStatus} from ${path}, got ${res.status}: ${rawText}`
    );
  }
  return { status: res.status, data, rawText };
}

async function run() {
  console.log(`Running Overture Milestone 2 smoke test against ${BASE_URL}...`);

  // 1. Health check
  const health = await api<{
    ok: boolean;
    database: string;
    hyperion: { available: boolean; version: string };
  }>('/health', { expectStatus: 200 });
  assert.equal(health.data.ok, true);
  assert.equal(health.data.database, 'ok');
  assert.equal(health.data.hyperion.available, true);
  console.log(`  [1/8] Health OK — ${health.data.hyperion.version}`);

  // 2. Register throwaway account
  const email = `smoke-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@overture.test`;
  const password = 'OvertureSmokePassword!2026';
  const reg = await api<{
    accessToken: string;
    refreshToken: string;
    user: { id: string; email: string };
  }>('/auth/register', {
    method: 'POST',
    body: { email, password, displayName: 'Smoke Tester' },
    expectStatus: 201,
  });
  let accessToken = reg.data.accessToken;
  const oldRefreshToken = reg.data.refreshToken;
  assert.ok(accessToken && oldRefreshToken);
  console.log('  [2/8] Registration & JWT OK');

  // 3. Refresh token rotation & reuse rejection
  const refreshed = await api<{ accessToken: string; refreshToken: string }>('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: oldRefreshToken },
    expectStatus: 200,
  });
  accessToken = refreshed.data.accessToken;
  assert.notEqual(refreshed.data.refreshToken, oldRefreshToken);
  await api('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: oldRefreshToken },
    expectStatus: 401,
  });
  // Re-login after reuse detection revoked the family
  const login = await api<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email, password },
    expectStatus: 200,
  });
  accessToken = login.data.accessToken;
  console.log('  [3/8] Refresh rotation & reuse detection OK');

  // 4. Create repertoire + import multi-variation PGN with transposition
  const createdRep = await api<{ repertoire: { id: string } }>('/repertoires', {
    method: 'POST',
    token: accessToken,
    body: { name: 'Ruy Lopez Smoke', side: 'white' },
    expectStatus: 201,
  });
  const repId = createdRep.data.repertoire.id;

  const pgn = `[Event "Ruy Lopez & Transposition"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 (3... Nf6 4. O-O Nxe4) 4. Ba4 Nf6 *

[Event "Move-order Transposition"]

1. Nf3 Nc6 2. e4 e5 3. Bb5 *`;

  const imported = await api<{
    importedMoves: number;
    newMoves: number;
    metrics: { totalPlayerMoves: number; movesDue: number };
  }>(`/repertoires/${repId}/import-pgn`, {
    method: 'POST',
    token: accessToken,
    body: { pgn, chapterName: 'Morphy Defense' },
    expectStatus: 200,
  });
  assert.ok(imported.data.importedMoves >= 7);
  assert.ok(imported.data.metrics.totalPlayerMoves >= 4);
  console.log(
    `  [4/8] Repertoire & PGN import OK (${imported.data.importedMoves} edges, ${imported.data.metrics.totalPlayerMoves} player moves)`
  );

  // 5. Build 5-min FSRS-6 drill session, submit review, verify stats & PGN export
  const session = await api<{
    totalSteps: number;
    sequences: Array<{ steps: Array<{ cardId: string; targetSan: string }> }>;
  }>('/drills/session', {
    method: 'POST',
    token: accessToken,
    body: { repertoireId: repId, durationMinutes: 5 },
    expectStatus: 200,
  });
  assert.ok(session.data.totalSteps >= 1);
  const firstCardId = session.data.sequences[0]?.steps[0]?.cardId;
  assert.ok(firstCardId);

  const review = await api<{ card: { reps: number; state: string } }>('/drills/review', {
    method: 'POST',
    token: accessToken,
    body: { cardId: firstCardId, rating: 3, elapsedMs: 1900, chainLength: 1 },
    expectStatus: 200,
  });
  assert.equal(review.data.card.reps, 1);

  const stats = await api<{ reviewsToday: number; totals: { totalPlayerMoves: number } }>(
    '/stats/overview',
    { token: accessToken, expectStatus: 200 }
  );
  assert.equal(stats.data.reviewsToday, 1);

  const exported = await api(`/repertoires/${repId}/export-pgn`, {
    token: accessToken,
    expectStatus: 200,
  });
  assert.ok(exported.rawText.includes('1. e4'));
  console.log('  [5/8] FSRS-6 drill, review, stats & PGN export OK');

  // 6. Hyperion live analysis + DB cache verification
  const testFen = `rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1`;
  const analysis1 = await api<{
    engineVersion: string;
    bestMoveUci: string;
    bestMoveSan: string;
    wdlWhite: { win: number; draw: number; loss: number };
    lines: Array<{ pvSan: string[]; scoreWhiteCp: number | null }>;
    cached: boolean;
  }>('/analysis/hyperion', {
    method: 'POST',
    token: accessToken,
    body: { fen: testFen, mode: 'quick', depth: 12 },
    expectStatus: 200,
  });
  assert.ok(analysis1.data.bestMoveUci);
  assert.ok(analysis1.data.bestMoveSan);
  assert.ok(analysis1.data.lines.length >= 1);
  const wdl = analysis1.data.wdlWhite;
  assert.ok(wdl && wdl.win + wdl.draw + wdl.loss >= 995);

  const analysis2 = await api<{ cached: boolean }>('/analysis/hyperion', {
    method: 'POST',
    token: accessToken,
    body: { fen: testFen, mode: 'quick', depth: 12 },
    expectStatus: 200,
  });
  assert.equal(analysis2.data.cached, true);
  console.log(
    `  [6/8] Hyperion live + cache OK (best: ${analysis1.data.bestMoveSan}, cp=${analysis1.data.lines[0]?.scoreWhiteCp}, cached2=${analysis2.data.cached})`
  );

  // 7. Lichess explorer
  const explorer = await api<{ source: string; data: { moves?: unknown[] } }>(
    '/explorer/lichess?source=masters',
    { token: accessToken, expectStatus: 200 }
  );
  assert.equal(explorer.data.source, 'masters');
  assert.ok(Array.isArray(explorer.data.data.moves));
  console.log('  [7/10] Lichess Masters explorer OK');

  // 8. Account preferences, avatar upload/fetch, password change, and forgot-password endpoint
  const patchedAcct = await api<{ user: { themePref: string; boardPreset: string } }>('/account', {
    method: 'PATCH',
    token: accessToken,
    body: { themePref: 'light', boardPreset: 'slate' },
    expectStatus: 200,
  });
  assert.equal(patchedAcct.data.user.themePref, 'light');
  assert.equal(patchedAcct.data.user.boardPreset, 'slate');

  const tinyPngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const avatarRes = await api<{ user: { avatarUrl: string | null } }>('/account/avatar', {
    method: 'POST',
    token: accessToken,
    body: { dataUrl: tinyPngDataUrl },
    expectStatus: 200,
  });
  assert.ok(avatarRes.data.user.avatarUrl?.startsWith('/api/v1/avatars/'));
  const avatarFetch = await fetch(
    `${BASE_URL.replace(/\/api\/v1$/, '')}${avatarRes.data.user.avatarUrl}`
  );
  assert.equal(avatarFetch.status, 200);
  assert.equal(avatarFetch.headers.get('content-type'), 'image/png');

  const nextPassword = 'OvertureRotatedPassword!2026';
  await api('/account/password', {
    method: 'POST',
    token: accessToken,
    body: { currentPassword: password, newPassword: nextPassword },
    expectStatus: 200,
  });
  const relogin = await api<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: { email, password: nextPassword },
    expectStatus: 200,
  });
  accessToken = relogin.data.accessToken;

  const forgot = await api<{ ok: boolean }>('/auth/forgot-password', {
    method: 'POST',
    body: { email: 'nonexistent-smoke@overture.test' },
    expectStatus: 200,
  });
  assert.equal(forgot.data.ok, true);
  console.log('  [8/10] Account preferences, avatar upload/fetch, password change & forgot-password OK');

  // 9. Stripe Checkout session creation (when configured)
  const billingStatus = await api<{ stripeConfigured: boolean }>('/billing/status', {
    token: accessToken,
    expectStatus: 200,
  });
  if (billingStatus.data.stripeConfigured) {
    const checkout = await api<{ sessionId: string; url: string | null }>(
      '/billing/stripe/checkout',
      {
        method: 'POST',
        token: accessToken,
        body: { plan: 'pro_monthly' },
        expectStatus: 200,
      }
    );
    assert.ok(checkout.data.url?.startsWith('https://checkout.stripe.com/'));
    console.log('  [9/10] Live Stripe Checkout session creation OK');
  } else {
    console.log('  [9/10] Stripe Checkout skipped (not configured)');
  }

  // 10. Account deletion (App Store Guideline 5.1.1(v)) & purge check
  const del = await api<{ ok: boolean }>('/account', {
    method: 'DELETE',
    token: accessToken,
    expectStatus: 200,
  });
  assert.equal(del.data.ok, true);

  await api('/account', {
    token: accessToken,
    expectStatus: 401,
  });
  console.log('  [10/10] Account deletion & purge OK');
  console.log('ALL SMOKE CHECKS PASSED!');
}

void run().catch(err => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
