import { existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';
import { createAuthRoutes } from './auth/routes';
import { isSmtpConfigured } from './auth/email';
import { createBillingRoutes } from './billing/routes';
import { HttpError, type ServerContext } from './context';
import { createDrillRoutes } from './drills/routes';
import { EngineBusyError } from './engine/hyperion-pool';
import { createLichessRoutes } from './engine/lichess';
import { createAnalysisRoutes } from './engine/routes';
import { createRateLimiter } from './middleware/rate-limit';
import { createRepertoireRoutes } from './repertoires/routes';

function renderQuietMasteryLandingHtml(gitSha: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Overture — Chess Openings</title>
  <style>
    :root {
      --canvas: #0B0C0E;
      --surface: #14161A;
      --surface-2: #1C1F25;
      --text: #F4F3EF;
      --muted: #9B9CA4;
      --border: rgba(255, 255, 255, 0.08);
      --brass: #C9A96E;
      --sage: #5FA777;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--canvas);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "SF Pro Text", sans-serif;
      display: grid;
      place-items: center;
      padding: 24px;
    }
    main {
      width: 100%;
      max-width: 560px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 36px 32px;
    }
    .eyebrow {
      font-size: 12px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--brass);
      margin-bottom: 12px;
    }
    h1 {
      font-family: "Playfair Display", "New York", Georgia, serif;
      font-weight: 600;
      font-size: 44px;
      line-height: 1.05;
      margin: 0 0 12px;
      letter-spacing: -0.02em;
    }
    p {
      color: var(--muted);
      font-size: 15px;
      line-height: 1.6;
      margin: 0 0 24px;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
      font-variant-numeric: tabular-nums;
      font-size: 13px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 7px 12px;
      border-radius: 999px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      color: var(--text);
      text-decoration: none;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--sage);
    }
    a.pill:hover {
      border-color: var(--brass);
    }
  </style>
</head>
<body>
  <main>
    <div class="eyebrow">Quiet Mastery</div>
    <h1>Overture</h1>
    <p>
      Explore chess openings with Hyperion and Lichess Masters, build your White and Black
      repertoires, and practice your lines with quick daily drills.
    </p>
    <div class="meta">
      <a class="pill" href="/overture/api/v1/health"><span class="dot"></span>API Health</a>
      <span class="pill">Build ${gitSha}</span>
    </div>
  </main>
</body>
</html>`;
}

export function createApp(ctx: ServerContext): Hono {
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: origin => origin || '*',
      credentials: true,
    })
  );

  // Strip /overture prefix when requests hit the server directly without Caddy handle_path
  app.use('*', async (c, next) => {
    const p = c.req.path;
    if (p.startsWith('/overture/api/') || p === '/overture/api') {
      const url = new URL(c.req.url);
      url.pathname = url.pathname.replace(/^\/overture/, '') || '/';
      return app.fetch(new Request(url.toString(), c.req.raw));
    }
    await next();
  });

  app.use('*', async (c, next) => {
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-Frame-Options', 'DENY');
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof EngineBusyError) {
      c.header('Retry-After', '5');
      return c.json({ error: err.message, code: err.code }, 503);
    }

    if (err instanceof HttpError) {
      return c.json(
        {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.details ?? {}),
        },
        err.status as ContentfulStatusCode
      );
    }

    if (err instanceof ZodError) {
      const firstIssue = err.issues[0];
      return c.json(
        {
          error: firstIssue?.message || 'Validation error.',
          code: 'VALIDATION_ERROR',
          issues: err.issues,
        },
        400
      );
    }

    console.error('[overture-server] Unhandled error:', err);
    return c.json(
      {
        error: 'Internal server error.',
        code: 'INTERNAL_ERROR',
      },
      500
    );
  });

  app.get('/api/v1/health', async c => {
    const dbOk = await ctx.db.ping();
    const hyperionStatus = ctx.hyperion.getStatus();

    return c.json(
      {
        ok: dbOk,
        service: 'overture-server',
        gitSha: ctx.config.gitSha,
        database: dbOk ? 'ok' : 'error',
        hyperion: hyperionStatus,
        features: {
          googleAuth: Boolean(ctx.config.googleClientId && ctx.config.googleClientSecret),
          stripe: Boolean(ctx.config.stripeSecretKey),
          smtp: isSmtpConfigured(ctx.config),
          lichessToken: Boolean(ctx.config.lichessApiToken),
        },
        timestamp: new Date().toISOString(),
      },
      dbOk ? 200 : 503
    );
  });

  const disableLimits = ctx.config.nodeEnv === 'test';
  const authLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 20,
    keyPrefix: 'auth',
    disabled: disableLimits,
  });
  const resetLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    max: 8,
    keyPrefix: 'reset',
    disabled: disableLimits,
  });
  const engineLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    keyPrefix: 'engine',
    disabled: disableLimits,
  });
  const explorerLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    keyPrefix: 'explorer',
    disabled: disableLimits,
  });

  app.use('/api/v1/auth/login', authLimiter);
  app.use('/api/v1/auth/register', authLimiter);
  app.use('/api/v1/auth/mobile/exchange', authLimiter);
  app.use('/api/v1/auth/forgot-password', resetLimiter);
  app.use('/api/v1/auth/reset-password', resetLimiter);
  app.use('/api/v1/analysis/hyperion', engineLimiter);
  app.use('/api/v1/analysis/hyperion/stream', engineLimiter);
  app.use('/api/v1/explorer/lichess', explorerLimiter);

  app.route('/', createAuthRoutes(ctx));
  app.route('/', createRepertoireRoutes(ctx));
  app.route('/', createDrillRoutes(ctx));
  app.route('/', createAnalysisRoutes(ctx));
  app.route('/', createLichessRoutes(ctx));
  app.route('/', createBillingRoutes(ctx));

  // Return JSON 404 for unknown API endpoints
  app.all('/api/*', c =>
    c.json({ error: 'API endpoint not found.', code: 'NOT_FOUND' }, 404)
  );

  const renderLegalHtml = (kind: 'privacy' | 'terms' | 'support') => {
    const title =
      kind === 'privacy'
        ? 'Privacy Policy'
        : kind === 'terms'
          ? 'Terms of Service'
          : 'Support';
    const heading =
      kind === 'privacy'
        ? 'Overture Privacy Policy'
        : kind === 'terms'
          ? 'Overture Terms of Service'
          : 'Overture Support';
    const body =
      kind === 'privacy'
        ? `<p>Overture collects only the account information needed to sync your chess opening repertoires, spaced repetition review history, display name, profile preferences, and optional profile photo across your devices.</p>
           <p>If you sign in with Apple or Google, we receive your verified subject ID, email address, and optional name/avatar solely to create and authenticate your Overture account. None of your data is used for third-party advertising or cross-app tracking.</p>
           <p>Payment processing for Overture Pro and analysis credit packs is handled by Apple App Store (StoreKit) or Stripe. Overture does not store raw payment card numbers.</p>
           <p>You can permanently delete your account and all stored repertoires, review logs, tokens, and profile data at any time from Settings &rarr; Security &rarr; Delete Account. Contact: <a href="mailto:claudio@cmc-growth.com">claudio@cmc-growth.com</a>.</p>`
        : kind === 'terms'
          ? `<p>Overture is an editorial chess opening study and practice application operated by CMC Growth Partners Oy.</p>
             <p>Auto-renewable Overture Pro subscriptions (Monthly or Yearly) and one-time Analysis Credit packs may be purchased via the Apple App Store or Stripe. For Apple App Store subscriptions, payment is charged to your Apple Account at confirmation of purchase and renews automatically unless canceled at least 24 hours before the end of the current period. Manage or cancel anytime in App Store Account Settings.</p>
             <p>Engine analysis is powered by <a href="https://github.com/mkd/hyperion">Hyperion</a>, developed by Claudio M. Camacho. Support &amp; inquiries: <a href="mailto:claudio@cmc-growth.com">claudio@cmc-growth.com</a>.</p>`
          : `<p>Need help with Overture on iPhone, iPad, or Web? Reach us directly at <a href="mailto:claudio@cmc-growth.com">claudio@cmc-growth.com</a>.</p>
             <ul>
               <li><strong>Repertoire Sync:</strong> Your White and Black opening trees sync automatically across iOS and <a href="https://cmc-growth.com/overture/">Web</a> when signed in.</li>
               <li><strong>Subscriptions &amp; Restore Purchases:</strong> Open Settings (your avatar) &rarr; Subscription to upgrade, buy Analysis Credits, or restore App Store purchases.</li>
               <li><strong>Manage Subscription:</strong> Apple App Store subscriptions can be managed or canceled anytime in iOS Settings &rarr; Apple Account &rarr; Subscriptions.</li>
               <li><strong>Account Deletion:</strong> Open Settings &rarr; Security &rarr; Delete Account to permanently erase your account and data.</li>
             </ul>`;

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — Overture</title>
  <style>
    body { margin: 0; background: #0B0C0E; color: #F4F3EF; font-family: -apple-system, BlinkMacSystemFont, Inter, sans-serif; padding: 40px 20px; line-height: 1.65; }
    main { max-width: 680px; margin: 0 auto; background: #14161A; border: 1px solid rgba(255,255,255,0.08); border-radius: 16px; padding: 32px; }
    h1 { font-family: Georgia, serif; font-weight: 400; margin: 0 0 8px; }
    a { color: #C9A96E; }
    ul { padding-left: 20px; }
    li { margin-bottom: 10px; }
    .muted { color: #9B9CA4; font-size: 13px; margin-bottom: 24px; }
  </style>
</head>
<body>
  <main>
    <h1>${heading}</h1>
    <div class="muted">CMC Growth Partners Oy · Last updated December 13, 2026</div>
    ${body}
    <p><a href="/overture/">&larr; Back to Overture</a></p>
  </main>
</body>
</html>`;
  };

  app.get('/privacy', c => c.html(renderLegalHtml('privacy')));
  app.get('/overture/privacy', c => c.html(renderLegalHtml('privacy')));
  app.get('/terms', c => c.html(renderLegalHtml('terms')));
  app.get('/overture/terms', c => c.html(renderLegalHtml('terms')));
  app.get('/support', c => c.html(renderLegalHtml('support')));
  app.get('/overture/support', c => c.html(renderLegalHtml('support')));

  const webDistDir = resolve(import.meta.dir, '../../web/dist');
  const indexHtmlPath = join(webDistDir, 'index.html');

  if (existsSync(indexHtmlPath)) {
    app.get('*', async c => {
      const p = c.req.path;
      const rel = p.replace(/^\/overture(\/|$)/, '/').replace(/^\/+/, '');

      if (rel.length > 0) {
        const filePath = resolve(webDistDir, rel);
        if (
          filePath.startsWith(webDistDir + sep) &&
          existsSync(filePath) &&
          statSync(filePath).isFile()
        ) {
          const file = Bun.file(filePath);
          c.header('Content-Type', file.type);
          if (rel.startsWith('assets/')) {
            c.header('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            c.header('Cache-Control', 'public, max-age=86400');
          }
          return c.body(file);
        }

        if (rel.startsWith('assets/')) {
          return c.notFound();
        }
      }

      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      return c.html(await Bun.file(indexHtmlPath).text());
    });
  } else {
    const landingHtml = renderQuietMasteryLandingHtml(ctx.config.gitSha);
    app.get('/', c => c.html(landingHtml));
    app.get('/overture', c => c.html(landingHtml));
    app.get('/overture/', c => c.html(landingHtml));
  }

  return app;
}
