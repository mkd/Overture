import { existsSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';
import { createAuthRoutes } from './auth/routes';
import { createBillingRoutes } from './billing/routes';
import { HttpError, type ServerContext } from './context';
import { createDrillRoutes } from './drills/routes';
import { EngineBusyError } from './engine/hyperion-pool';
import { createLichessRoutes } from './engine/lichess';
import { createAnalysisRoutes } from './engine/routes';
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
      font-family: "Instrument Serif", "New York", Georgia, serif;
      font-weight: 400;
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
      Editorial chess opening repertoire studio powered by canonical FEN transposition graphs,
      FSRS-6 spaced repetition, and server-side Hyperion NNUE analysis.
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
        },
        timestamp: new Date().toISOString(),
      },
      dbOk ? 200 : 503
    );
  });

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
