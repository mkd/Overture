import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createRateLimiter } from '../src/middleware/rate-limit';

describe('Rate limiter middleware', () => {
  test('enforces per-IP limit, sets Retry-After on 429, separates IPs, and resets after window', async () => {
    const app = new Hono();
    app.use(
      '/limited',
      createRateLimiter({
        windowMs: 80,
        max: 2,
        keyPrefix: 'test-rl',
      })
    );
    app.get('/limited', c => c.json({ ok: true }));

    // IP A: 2 allowed, 3rd rejected with 429
    const r1 = await app.request('/limited', { headers: { 'x-forwarded-for': '203.0.113.10' } });
    expect(r1.status).toBe(200);
    expect(r1.headers.get('X-RateLimit-Remaining')).toBe('1');

    const r2 = await app.request('/limited', { headers: { 'x-forwarded-for': '203.0.113.10' } });
    expect(r2.status).toBe(200);
    expect(r2.headers.get('X-RateLimit-Remaining')).toBe('0');

    const r3 = await app.request('/limited', { headers: { 'x-forwarded-for': '203.0.113.10' } });
    expect(r3.status).toBe(429);
    expect(r3.headers.get('Retry-After')).toBe('1');
    const body = (await r3.json()) as { code: string };
    expect(body.code).toBe('RATE_LIMITED');

    // Different IP B still succeeds independently
    const rOther = await app.request('/limited', { headers: { 'x-forwarded-for': '203.0.113.99' } });
    expect(rOther.status).toBe(200);

    // After windowMs expires, IP A can make requests again
    await Bun.sleep(95);
    const rReset = await app.request('/limited', { headers: { 'x-forwarded-for': '203.0.113.10' } });
    expect(rReset.status).toBe(200);
  });
});
