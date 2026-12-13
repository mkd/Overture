import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import Stripe from 'stripe';
import { z } from 'zod';
import { getUserEntitlement } from '../billing/entitlements';
import {
  HttpError,
  VALID_BOARD_PRESETS,
  VALID_PIECE_STYLES,
  VALID_THEME_PREFS,
  toPublicUser,
  type ServerContext,
  type UserRow,
} from '../context';
import type { DbQueryable } from '../db/client';
import {
  encodeOAuthState,
  generateRefreshToken,
  generateResetCode,
  hashPassword,
  hashRefreshToken,
  signAccessToken,
  verifyAppleIdentityToken,
  verifyGoogleIdToken,
  verifyOAuthState,
  verifyPassword,
} from './crypto';
import { isSmtpConfigured, sendPasswordResetEmail, sendWelcomeEmail } from './email';
import { requireAuth, type AuthEnv } from './middleware';

const USER_COLS =
  'id, email, password_hash, display_name, role, preferred_session_minutes, avatar_url, theme_pref, board_preset, piece_style, created_at, updated_at';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AVATAR_DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;
const MAX_AVATAR_BYTES = 512 * 1024;

const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  displayName: z.string().trim().min(1).max(80).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().email().max(255),
});

const resetPasswordSchema = z.object({
  email: z.string().trim().email().max(255),
  code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits.'),
  newPassword: z.string().min(8).max(128),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128).optional(),
  newPassword: z.string().min(8).max(128),
});

const avatarUploadSchema = z.object({
  dataUrl: z.string().min(32).max(900_000),
});

const refreshSchema = z
  .object({
    refreshToken: z.string().min(16).max(512).optional(),
  })
  .optional();

const mobileExchangeSchema = z.object({
  ticket: z.string().trim().min(16).max(256),
});

interface MobileOAuthTicketRecord {
  accessToken: string;
  refreshToken: string;
  userId: string;
  expiresAt: number;
}

const MOBILE_OAUTH_TICKET_TTL_MS = 120_000;
const MOBILE_OAUTH_MAX_TICKETS = 2_000;

const appleSignInSchema = z.object({
  identityToken: z.string().min(16),
  displayName: z.string().trim().min(1).max(80).optional(),
});

const googleSignInSchema = z.object({
  idToken: z.string().min(16),
  displayName: z.string().trim().min(1).max(80).optional(),
});

const patchAccountSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80).optional(),
    preferredSessionMinutes: z
      .union([z.literal(5), z.literal(10), z.literal(15)])
      .optional(),
    themePref: z.enum(VALID_THEME_PREFS).optional(),
    boardPreset: z.enum(VALID_BOARD_PRESETS).optional(),
    pieceStyle: z.enum(VALID_PIECE_STYLES).optional(),
  })
  .refine(
    data =>
      data.displayName !== undefined ||
      data.preferredSessionMinutes !== undefined ||
      data.themePref !== undefined ||
      data.boardPreset !== undefined ||
      data.pieceStyle !== undefined,
    { message: 'At least one account setting must be provided.' }
  );

function isValidImageMagicBytes(mime: string, buf: Buffer): boolean {
  if (mime === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  if (mime === 'image/jpeg') {
    return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function isHttpsRequest(c: Context, ctx: ServerContext): boolean {
  const proto = c.req.header('x-forwarded-proto');
  if (proto) return proto.split(',')[0]?.trim() === 'https';
  if (c.req.url.startsWith('https://')) return true;
  return ctx.config.nodeEnv === 'production' && ctx.config.publicUrl.startsWith('https://');
}

function setSessionCookies(
  c: Context,
  ctx: ServerContext,
  accessToken: string,
  refreshToken: string
): void {
  const secure = isHttpsRequest(c, ctx);
  setCookie(c, 'ov_access', accessToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: ctx.config.accessTokenTtlSeconds,
  });
  setCookie(c, 'ov_refresh', refreshToken, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: ctx.config.refreshTokenTtlDays * 86400,
  });
}

function clearSessionCookies(c: Context): void {
  deleteCookie(c, 'ov_access', { path: '/' });
  deleteCookie(c, 'ov_refresh', { path: '/' });
}

async function ensureAdminRoleIfMatched(
  db: DbQueryable,
  ctx: ServerContext,
  user: UserRow
): Promise<UserRow> {
  if (user.email.toLowerCase() === ctx.config.adminEmail && user.role !== 'admin') {
    const res = await db.query<UserRow>(
      `UPDATE users
       SET role = 'admin', updated_at = NOW()
       WHERE id = $1
       RETURNING ${USER_COLS}`,
      [user.id]
    );
    return res.rows[0] ?? { ...user, role: 'admin' };
  }
  return user;
}

async function issueSessionTokens(
  db: DbQueryable,
  ctx: ServerContext,
  user: UserRow,
  userAgent: string | undefined
): Promise<{ accessToken: string; refreshToken: string }> {
  const accessToken = signAccessToken(
    { sub: user.id, email: user.email, role: user.role },
    ctx.config.jwtSecret,
    ctx.config.accessTokenTtlSeconds
  );
  const refreshToken = generateRefreshToken();
  const tokenHash = hashRefreshToken(refreshToken);
  const expiresAt = new Date(
    Date.now() + ctx.config.refreshTokenTtlDays * 86400 * 1000
  ).toISOString();

  await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, user_agent, expires_at)
     VALUES ($1, $2, $3, $4::timestamptz)`,
    [user.id, tokenHash, userAgent?.slice(0, 255) ?? null, expiresAt]
  );

  return { accessToken, refreshToken };
}

async function findOrCreateOAuthUser(
  db: DbQueryable,
  ctx: ServerContext,
  params: {
    provider: 'apple' | 'google';
    providerUserId: string;
    email?: string;
    emailVerified: boolean;
    displayName?: string;
    avatarUrl?: string;
  }
): Promise<UserRow> {
  const existingLink = await db.query<UserRow>(
    `SELECT u.id, u.email, u.password_hash, u.display_name, u.role,
            u.preferred_session_minutes, u.avatar_url, u.theme_pref, u.board_preset,
            u.piece_style, u.created_at, u.updated_at
     FROM oauth_identities oi
     JOIN users u ON u.id = oi.user_id
     WHERE oi.provider = $1 AND oi.provider_user_id = $2`,
    [params.provider, params.providerUserId]
  );
  if (existingLink.rows[0]) {
    let found = await ensureAdminRoleIfMatched(db, ctx, existingLink.rows[0]);
    if (!found.avatar_url && params.avatarUrl) {
      const updated = await db.query<UserRow>(
        `UPDATE users SET avatar_url = $1, updated_at = NOW() WHERE id = $2 RETURNING ${USER_COLS}`,
        [params.avatarUrl, found.id]
      );
      found = updated.rows[0] ?? found;
    }
    return found;
  }

  let user: UserRow | null = null;
  const normalizedEmail = params.email?.trim().toLowerCase();

  if (normalizedEmail && params.emailVerified) {
    const byEmail = await db.query<UserRow>(
      `SELECT ${USER_COLS}
       FROM users
       WHERE email = $1`,
      [normalizedEmail]
    );
    user = byEmail.rows[0] ?? null;
  }

  if (!user) {
    const fallbackEmail =
      normalizedEmail ?? `${params.provider}_${params.providerUserId}@oauth.overture.local`;
    const role = fallbackEmail === ctx.config.adminEmail ? 'admin' : 'user';
    const defaultName =
      params.displayName?.trim() ||
      (normalizedEmail ? normalizedEmail.split('@')[0] : undefined) ||
      'Chess Player';

    const inserted = await db.query<UserRow>(
      `INSERT INTO users (email, password_hash, display_name, role, avatar_url)
       VALUES ($1, NULL, $2, $3, $4)
       RETURNING ${USER_COLS}`,
      [fallbackEmail, defaultName.slice(0, 80), role, params.avatarUrl ?? null]
    );
    user = inserted.rows[0] ?? null;
  } else {
    user = await ensureAdminRoleIfMatched(db, ctx, user);
    if (!user.avatar_url && params.avatarUrl) {
      const updated = await db.query<UserRow>(
        `UPDATE users SET avatar_url = $1, updated_at = NOW() WHERE id = $2 RETURNING ${USER_COLS}`,
        [params.avatarUrl, user.id]
      );
      user = updated.rows[0] ?? user;
    }
  }

  if (!user) {
    throw new HttpError(500, 'Failed to provision OAuth user account.');
  }

  await db.query(
    `INSERT INTO oauth_identities (user_id, provider, provider_user_id, provider_email)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider, provider_user_id) DO NOTHING`,
    [user.id, params.provider, params.providerUserId, normalizedEmail ?? null]
  );

  return user;
}

export function createAuthRoutes(ctx: ServerContext): Hono<AuthEnv> {
  const app = new Hono<AuthEnv>();
  const mobileOAuthTickets = new Map<string, MobileOAuthTicketRecord>();

  const pruneMobileTickets = (now: number) => {
    for (const [key, entry] of mobileOAuthTickets) {
      if (entry.expiresAt <= now) {
        mobileOAuthTickets.delete(key);
      }
    }
    while (mobileOAuthTickets.size >= MOBILE_OAUTH_MAX_TICKETS) {
      const oldest = mobileOAuthTickets.keys().next().value;
      if (oldest === undefined) break;
      mobileOAuthTickets.delete(oldest);
    }
  };

  app.post('/api/v1/auth/register', async c => {
    const body = registerSchema.parse(await c.req.json());
    const email = body.email.toLowerCase();
    const displayName = (body.displayName || email.split('@')[0] || 'Player').slice(0, 80);
    const passwordHash = await hashPassword(body.password);
    const role: 'user' | 'admin' = email === ctx.config.adminEmail ? 'admin' : 'user';

    const result = await ctx.db.transaction(async tx => {
      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM users WHERE email = $1`,
        [email]
      );
      if (existing.rows[0]) {
        throw new HttpError(409, 'An account with this email already exists.', 'EMAIL_EXISTS');
      }

      const created = await tx.query<UserRow>(
        `INSERT INTO users (email, password_hash, display_name, role)
         VALUES ($1, $2, $3, $4)
         RETURNING ${USER_COLS}`,
        [email, passwordHash, displayName, role]
      );
      const user = created.rows[0];
      if (!user) {
        throw new HttpError(500, 'Failed to create user.');
      }

      const tokens = await issueSessionTokens(tx, ctx, user, c.req.header('user-agent'));
      return { user, tokens };
    });

    void sendWelcomeEmail(ctx.config, result.user.email, result.user.display_name);

    setSessionCookies(c, ctx, result.tokens.accessToken, result.tokens.refreshToken);
    const entitlement = await getUserEntitlement(ctx.db, result.user);

    return c.json(
      {
        accessToken: result.tokens.accessToken,
        refreshToken: result.tokens.refreshToken,
        expiresIn: ctx.config.accessTokenTtlSeconds,
        user: toPublicUser(result.user),
        entitlement,
      },
      201
    );
  });

  app.post('/api/v1/auth/login', async c => {
    const body = loginSchema.parse(await c.req.json());
    const email = body.email.toLowerCase();

    const userRes = await ctx.db.query<UserRow>(
      `SELECT ${USER_COLS}
       FROM users
       WHERE email = $1`,
      [email]
    );
    const found = userRes.rows[0];
    if (!found || !found.password_hash) {
      throw new HttpError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    const valid = await verifyPassword(body.password, found.password_hash);
    if (!valid) {
      throw new HttpError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    const user = await ensureAdminRoleIfMatched(ctx.db, ctx, found);
    const tokens = await issueSessionTokens(ctx.db, ctx, user, c.req.header('user-agent'));
    setSessionCookies(c, ctx, tokens.accessToken, tokens.refreshToken);
    const entitlement = await getUserEntitlement(ctx.db, user);

    return c.json({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: ctx.config.accessTokenTtlSeconds,
      user: toPublicUser(user),
      entitlement,
    });
  });

  app.post('/api/v1/auth/forgot-password', async c => {
    const body = forgotPasswordSchema.parse(await c.req.json());
    const email = body.email.toLowerCase();
    const smtpConfigured = isSmtpConfigured(ctx.config);

    const userRes = await ctx.db.query<{ id: string; email: string }>(
      `SELECT id, email FROM users WHERE email = $1`,
      [email]
    );
    const user = userRes.rows[0];

    if (user) {
      const code = generateResetCode();
      const codeHash = hashRefreshToken(code);
      const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();

      await ctx.db.transaction(async tx => {
        await tx.query(
          `UPDATE password_reset_tokens
           SET used_at = NOW()
           WHERE user_id = $1 AND used_at IS NULL`,
          [user.id]
        );
        await tx.query(
          `INSERT INTO password_reset_tokens (user_id, code_hash, expires_at)
           VALUES ($1, $2, $3::timestamptz)`,
          [user.id, codeHash, expiresAt]
        );
      });

      if (smtpConfigured) {
        await sendPasswordResetEmail(ctx.config, user.email, code);
      }
    }

    return c.json({
      ok: true,
      smtpConfigured,
      message: smtpConfigured
        ? 'If an account matches that email, a 6-digit reset code has been sent.'
        : 'Password reset emails are not enabled on this deployment.',
    });
  });

  app.post('/api/v1/auth/reset-password', async c => {
    const body = resetPasswordSchema.parse(await c.req.json());
    const email = body.email.toLowerCase();
    const providedHash = Buffer.from(hashRefreshToken(body.code), 'hex');

    const resetResult = await ctx.db.transaction(async tx => {
      const userRes = await tx.query<UserRow>(
        `SELECT ${USER_COLS} FROM users WHERE email = $1 FOR UPDATE`,
        [email]
      );
      const foundUser = userRes.rows[0];
      if (!foundUser) {
        throw new HttpError(400, 'Invalid or expired reset code.', 'INVALID_RESET_CODE');
      }

      const tokenRes = await tx.query<{
        id: string;
        code_hash: string;
        attempts: number;
      }>(
        `SELECT id, code_hash, attempts
         FROM password_reset_tokens
         WHERE user_id = $1 AND used_at IS NULL AND expires_at > NOW()
         ORDER BY created_at DESC
         LIMIT 1
         FOR UPDATE`,
        [foundUser.id]
      );

      const tokenRow = tokenRes.rows[0];
      if (!tokenRow || tokenRow.attempts >= 5) {
        throw new HttpError(400, 'Reset code has expired or exceeded attempts.', 'INVALID_RESET_CODE');
      }

      const expectedHash = Buffer.from(tokenRow.code_hash, 'hex');
      const matches =
        expectedHash.length === providedHash.length && timingSafeEqual(expectedHash, providedHash);

      if (!matches) {
        await tx.query(
          `UPDATE password_reset_tokens SET attempts = attempts + 1 WHERE id = $1`,
          [tokenRow.id]
        );
        throw new HttpError(400, 'Incorrect verification code.', 'INVALID_RESET_CODE');
      }

      const newHash = await hashPassword(body.newPassword);
      const updatedRes = await tx.query<UserRow>(
        `UPDATE users
         SET password_hash = $1,
             role = CASE WHEN LOWER(email) = $2 THEN 'admin' ELSE role END,
             updated_at = NOW()
         WHERE id = $3
         RETURNING ${USER_COLS}`,
        [newHash, ctx.config.adminEmail, foundUser.id]
      );
      const updatedUser = updatedRes.rows[0] ?? foundUser;

      await tx.query(`UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`, [
        tokenRow.id,
      ]);
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
        [updatedUser.id]
      );

      const tokens = await issueSessionTokens(tx, ctx, updatedUser, c.req.header('user-agent'));
      return { user: updatedUser, tokens };
    });

    setSessionCookies(c, ctx, resetResult.tokens.accessToken, resetResult.tokens.refreshToken);
    const entitlement = await getUserEntitlement(ctx.db, resetResult.user);

    return c.json({
      accessToken: resetResult.tokens.accessToken,
      refreshToken: resetResult.tokens.refreshToken,
      expiresIn: ctx.config.accessTokenTtlSeconds,
      user: toPublicUser(resetResult.user),
      entitlement,
    });
  });

  app.post('/api/v1/auth/refresh', async c => {
    let rawBody: unknown = undefined;
    try {
      const text = await c.req.text();
      if (text.trim()) {
        rawBody = JSON.parse(text);
      }
    } catch {
      throw new HttpError(400, 'Malformed JSON request body.', 'INVALID_JSON');
    }

    const parsed = refreshSchema.parse(rawBody);
    const rawRefresh = parsed?.refreshToken?.trim() || getCookie(c, 'ov_refresh')?.trim() || '';
    if (!rawRefresh) {
      throw new HttpError(401, 'Refresh token is required.', 'MISSING_REFRESH_TOKEN');
    }

    const tokenHash = hashRefreshToken(rawRefresh);
    const userAgent = c.req.header('user-agent');

    const rotated = await ctx.db.transaction(async tx => {
      const tokenRes = await tx.query<{
        id: string;
        user_id: string;
        expires_at: Date | string;
        revoked_at: Date | string | null;
      }>(
        `SELECT id, user_id, expires_at, revoked_at
         FROM refresh_tokens
         WHERE token_hash = $1
         FOR UPDATE`,
        [tokenHash]
      );

      const record = tokenRes.rows[0];
      if (!record) {
        throw new HttpError(401, 'Invalid refresh token.', 'INVALID_REFRESH_TOKEN');
      }

      if (record.revoked_at) {
        await tx.query(
          `UPDATE refresh_tokens
           SET revoked_at = NOW()
           WHERE user_id = $1 AND revoked_at IS NULL`,
          [record.user_id]
        );
        throw new HttpError(401, 'Refresh token was already used or revoked.', 'TOKEN_REUSED');
      }

      const expiresAtMs = new Date(record.expires_at).getTime();
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
        await tx.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [record.id]);
        throw new HttpError(401, 'Refresh token has expired.', 'REFRESH_EXPIRED');
      }

      await tx.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [record.id]);

      const userRes = await tx.query<UserRow>(
        `SELECT ${USER_COLS}
         FROM users
         WHERE id = $1`,
        [record.user_id]
      );
      const found = userRes.rows[0];
      if (!found) {
        throw new HttpError(401, 'Account no longer exists.', 'ACCOUNT_NOT_FOUND');
      }

      const user = await ensureAdminRoleIfMatched(tx, ctx, found);
      const tokens = await issueSessionTokens(tx, ctx, user, userAgent);
      return { user, tokens };
    });

    setSessionCookies(c, ctx, rotated.tokens.accessToken, rotated.tokens.refreshToken);
    const entitlement = await getUserEntitlement(ctx.db, rotated.user);

    return c.json({
      accessToken: rotated.tokens.accessToken,
      refreshToken: rotated.tokens.refreshToken,
      expiresIn: ctx.config.accessTokenTtlSeconds,
      user: toPublicUser(rotated.user),
      entitlement,
    });
  });

  app.post('/api/v1/auth/logout', async c => {
    let rawRefresh = getCookie(c, 'ov_refresh')?.trim() || '';
    try {
      const text = await c.req.text();
      if (text.trim()) {
        const parsed = refreshSchema.parse(JSON.parse(text));
        if (parsed?.refreshToken) {
          rawRefresh = parsed.refreshToken.trim();
        }
      }
    } catch {
      // ignore malformed optional body on logout
    }

    if (rawRefresh) {
      await ctx.db.query(
        `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
        [hashRefreshToken(rawRefresh)]
      );
    }

    clearSessionCookies(c);
    return c.json({ ok: true });
  });

  app.post('/api/v1/auth/apple', async c => {
    const body = appleSignInSchema.parse(await c.req.json());

    let claims;
    try {
      claims = await verifyAppleIdentityToken(body.identityToken, ctx.config.appleClientIds);
    } catch (err) {
      throw new HttpError(
        401,
        err instanceof Error ? err.message : 'Invalid Apple identity token.',
        'APPLE_AUTH_FAILED'
      );
    }

    const session = await ctx.db.transaction(async tx => {
      const user = await findOrCreateOAuthUser(tx, ctx, {
        provider: 'apple',
        providerUserId: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified || Boolean(claims.email),
        displayName: body.displayName,
      });
      const tokens = await issueSessionTokens(tx, ctx, user, c.req.header('user-agent'));
      return { user, tokens };
    });

    setSessionCookies(c, ctx, session.tokens.accessToken, session.tokens.refreshToken);
    const entitlement = await getUserEntitlement(ctx.db, session.user);

    return c.json({
      accessToken: session.tokens.accessToken,
      refreshToken: session.tokens.refreshToken,
      expiresIn: ctx.config.accessTokenTtlSeconds,
      user: toPublicUser(session.user),
      entitlement,
    });
  });

  app.post('/api/v1/auth/google', async c => {
    const body = googleSignInSchema.parse(await c.req.json());

    let claims;
    try {
      claims = await verifyGoogleIdToken(body.idToken, ctx.config.googleClientIds);
    } catch (err) {
      throw new HttpError(
        401,
        err instanceof Error ? err.message : 'Invalid Google ID token.',
        'GOOGLE_AUTH_FAILED'
      );
    }

    const session = await ctx.db.transaction(async tx => {
      const user = await findOrCreateOAuthUser(tx, ctx, {
        provider: 'google',
        providerUserId: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified,
        displayName: body.displayName || claims.name,
        avatarUrl: claims.picture,
      });
      const tokens = await issueSessionTokens(tx, ctx, user, c.req.header('user-agent'));
      return { user, tokens };
    });

    setSessionCookies(c, ctx, session.tokens.accessToken, session.tokens.refreshToken);
    const entitlement = await getUserEntitlement(ctx.db, session.user);

    return c.json({
      accessToken: session.tokens.accessToken,
      refreshToken: session.tokens.refreshToken,
      expiresIn: ctx.config.accessTokenTtlSeconds,
      user: toPublicUser(session.user),
      entitlement,
    });
  });

  app.get('/api/v1/auth/google/start', c => {
    if (!ctx.config.googleClientId || !ctx.config.googleClientSecret) {
      throw new HttpError(
        503,
        'Google OAuth web redirect is not configured on this server.',
        'GOOGLE_OAUTH_UNCONFIGURED'
      );
    }

    const nonce = randomBytes(16).toString('base64url');
    const nextPath = c.req.query('next') || '/';
    const safeNext = nextPath.startsWith('/') ? nextPath : '/';
    const client = c.req.query('client') === 'ios' ? 'ios' : 'web';
    const state = encodeOAuthState(
      { nonce, issuedAt: Date.now(), next: safeNext, client },
      ctx.config.jwtSecret
    );

    setCookie(c, 'ov_oauth_nonce', nonce, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: isHttpsRequest(c, ctx),
      path: '/',
      maxAge: 600,
    });

    const redirectUri = `${ctx.config.publicUrl}/api/v1/auth/google/callback`;
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', ctx.config.googleClientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('prompt', 'select_account');

    return c.redirect(authUrl.toString());
  });

  app.get('/api/v1/auth/google/callback', async c => {
    if (!ctx.config.googleClientId || !ctx.config.googleClientSecret) {
      throw new HttpError(
        503,
        'Google OAuth web redirect is not configured.',
        'GOOGLE_OAUTH_UNCONFIGURED'
      );
    }

    const code = c.req.query('code') ?? '';
    const state = c.req.query('state') ?? '';
    const cookieNonce = getCookie(c, 'ov_oauth_nonce') ?? '';
    deleteCookie(c, 'ov_oauth_nonce', { path: '/' });

    const verifiedState = verifyOAuthState(state, cookieNonce, ctx.config.jwtSecret);
    if (!code || !verifiedState) {
      throw new HttpError(400, 'Invalid or expired OAuth state.', 'INVALID_OAUTH_STATE');
    }

    const redirectUri = `${ctx.config.publicUrl}/api/v1/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: ctx.config.googleClientId,
        client_secret: ctx.config.googleClientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!tokenRes.ok) {
      throw new HttpError(401, 'Google OAuth token exchange failed.', 'GOOGLE_AUTH_FAILED');
    }

    const tokenJson = (await tokenRes.json()) as { id_token?: string };
    if (!tokenJson.id_token) {
      throw new HttpError(401, 'Google OAuth response missing id_token.', 'GOOGLE_AUTH_FAILED');
    }

    const claims = await verifyGoogleIdToken(tokenJson.id_token, ctx.config.googleClientIds);

    const session = await ctx.db.transaction(async tx => {
      const user = await findOrCreateOAuthUser(tx, ctx, {
        provider: 'google',
        providerUserId: claims.sub,
        email: claims.email,
        emailVerified: claims.emailVerified,
        displayName: claims.name,
        avatarUrl: claims.picture,
      });
      const tokens = await issueSessionTokens(tx, ctx, user, c.req.header('user-agent'));
      return { user, tokens };
    });

    if (verifiedState.client === 'ios') {
      const now = Date.now();
      pruneMobileTickets(now);
      const ticket = randomBytes(32).toString('base64url');
      mobileOAuthTickets.set(ticket, {
        accessToken: session.tokens.accessToken,
        refreshToken: session.tokens.refreshToken,
        userId: session.user.id,
        expiresAt: now + MOBILE_OAUTH_TICKET_TTL_MS,
      });
      return c.redirect(`overture://auth/callback?ticket=${encodeURIComponent(ticket)}`);
    }

    setSessionCookies(c, ctx, session.tokens.accessToken, session.tokens.refreshToken);
    const nextPath = verifiedState.next && verifiedState.next.startsWith('/') ? verifiedState.next : '/';
    return c.redirect(`${ctx.config.publicUrl}${nextPath}`);
  });

  app.post('/api/v1/auth/mobile/exchange', async c => {
    const body = mobileExchangeSchema.parse(await c.req.json());
    const now = Date.now();
    const record = mobileOAuthTickets.get(body.ticket);
    if (record) {
      mobileOAuthTickets.delete(body.ticket);
    }
    pruneMobileTickets(now);

    if (!record || record.expiresAt <= now) {
      throw new HttpError(401, 'Invalid or expired sign-in ticket.', 'INVALID_MOBILE_TICKET');
    }

    const userRes = await ctx.db.query<UserRow>(
      `SELECT ${USER_COLS}
       FROM users
       WHERE id = $1`,
      [record.userId]
    );
    const found = userRes.rows[0];
    if (!found) {
      throw new HttpError(401, 'Account no longer exists.', 'ACCOUNT_NOT_FOUND');
    }

    const user = await ensureAdminRoleIfMatched(ctx.db, ctx, found);
    const entitlement = await getUserEntitlement(ctx.db, user);

    return c.json({
      accessToken: record.accessToken,
      refreshToken: record.refreshToken,
      expiresIn: ctx.config.accessTokenTtlSeconds,
      user: toPublicUser(user),
      entitlement,
    });
  });

  app.get('/api/v1/account', requireAuth(ctx), async c => {
    const user = await ensureAdminRoleIfMatched(ctx.db, ctx, c.get('user'));
    const [providersRes, entitlement] = await Promise.all([
      ctx.db.query<{ provider: 'apple' | 'google'; provider_email: string | null }>(
        `SELECT provider, provider_email FROM oauth_identities WHERE user_id = $1`,
        [user.id]
      ),
      getUserEntitlement(ctx.db, user),
    ]);

    return c.json({
      user: toPublicUser(user),
      providers: providersRes.rows.map(row => ({
        provider: row.provider,
        email: row.provider_email,
      })),
      entitlement,
      creditsBalance: entitlement.creditsBalance,
      limits: entitlement.limits,
    });
  });

  app.patch('/api/v1/account', requireAuth(ctx), async c => {
    const user = c.get('user');
    const body = patchAccountSchema.parse(await c.req.json());

    const updatedRes = await ctx.db.query<UserRow>(
      `UPDATE users
       SET display_name = COALESCE($1, display_name),
           preferred_session_minutes = COALESCE($2, preferred_session_minutes),
           theme_pref = COALESCE($3, theme_pref),
           board_preset = COALESCE($4, board_preset),
           piece_style = COALESCE($5, piece_style),
           updated_at = NOW()
       WHERE id = $6
       RETURNING ${USER_COLS}`,
      [
        body.displayName ?? null,
        body.preferredSessionMinutes ?? null,
        body.themePref ?? null,
        body.boardPreset ?? null,
        body.pieceStyle ?? null,
        user.id,
      ]
    );
    const updated = updatedRes.rows[0] ?? user;
    const entitlement = await getUserEntitlement(ctx.db, updated);

    return c.json({
      user: toPublicUser(updated),
      entitlement,
    });
  });

  app.post('/api/v1/account/password', requireAuth(ctx), async c => {
    const user = c.get('user');
    const body = changePasswordSchema.parse(await c.req.json());

    if (user.password_hash) {
      if (!body.currentPassword) {
        throw new HttpError(400, 'Current password is required.', 'CURRENT_PASSWORD_REQUIRED');
      }
      const valid = await verifyPassword(body.currentPassword, user.password_hash);
      if (!valid) {
        throw new HttpError(401, 'Current password is incorrect.', 'INVALID_CREDENTIALS');
      }
    }

    const newHash = await hashPassword(body.newPassword);
    await ctx.db.query(
      `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [newHash, user.id]
    );

    return c.json({ ok: true, hasPassword: true });
  });

  app.post('/api/v1/account/avatar', requireAuth(ctx), async c => {
    const user = c.get('user');
    const body = avatarUploadSchema.parse(await c.req.json());
    const match = body.dataUrl.match(AVATAR_DATA_URL_RE);
    if (!match?.[1] || !match[2]) {
      throw new HttpError(
        400,
        'Profile photo must be a PNG, JPEG, or WebP data URL.',
        'INVALID_AVATAR_FORMAT'
      );
    }

    const mime = match[1];
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0 || buf.length > MAX_AVATAR_BYTES) {
      throw new HttpError(
        400,
        'Profile photo exceeds 512 KB maximum size.',
        'AVATAR_TOO_LARGE'
      );
    }
    if (!isValidImageMagicBytes(mime, buf)) {
      throw new HttpError(400, 'Invalid image file payload.', 'INVALID_AVATAR_BYTES');
    }

    const avatarUrl = `/api/v1/avatars/${user.id}?v=${Date.now()}`;
    const updatedRes = await ctx.db.query<UserRow>(
      `UPDATE users
       SET avatar_data = $1,
           avatar_mime = $2,
           avatar_url = $3,
           updated_at = NOW()
       WHERE id = $4
       RETURNING ${USER_COLS}`,
      [buf, mime, avatarUrl, user.id]
    );
    const updated = updatedRes.rows[0] ?? { ...user, avatar_url: avatarUrl };

    return c.json({ user: toPublicUser(updated) });
  });

  app.delete('/api/v1/account/avatar', requireAuth(ctx), async c => {
    const user = c.get('user');
    const updatedRes = await ctx.db.query<UserRow>(
      `UPDATE users
       SET avatar_data = NULL,
           avatar_mime = NULL,
           avatar_url = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING ${USER_COLS}`,
      [user.id]
    );
    const updated = updatedRes.rows[0] ?? { ...user, avatar_url: null };
    return c.json({ user: toPublicUser(updated) });
  });

  app.get('/api/v1/avatars/:userId', async c => {
    const userId = c.req.param('userId');
    if (!UUID_RE.test(userId)) {
      return c.notFound();
    }

    const res = await ctx.db.query<{
      avatar_data: Buffer | Uint8Array | null;
      avatar_mime: string | null;
    }>(
      `SELECT avatar_data, avatar_mime FROM users WHERE id = $1`,
      [userId]
    );
    const row = res.rows[0];
    if (!row?.avatar_data || !row.avatar_mime) {
      return c.notFound();
    }

    return new Response(new Uint8Array(row.avatar_data), {
      status: 200,
      headers: {
        'content-type': row.avatar_mime,
        'cache-control': 'public, max-age=86400',
      },
    });
  });

  app.delete('/api/v1/account', requireAuth(ctx), async c => {
    const user = c.get('user');

    const entRes = await ctx.db.query<{
      source: 'stripe' | 'apple' | 'admin';
      status: string;
      external_subscription_id: string | null;
    }>(
      `SELECT source, status, external_subscription_id
       FROM entitlements
       WHERE user_id = $1`,
      [user.id]
    );

    const subscriptionGuidance: Array<{
      source: 'stripe' | 'apple' | 'admin';
      actionTaken: string;
      message: string;
      manageUrl?: string;
    }> = [];

    const stripe = ctx.config.stripeSecretKey
      ? new Stripe(ctx.config.stripeSecretKey)
      : null;

    for (const ent of entRes.rows) {
      if (ent.source === 'stripe' && ent.external_subscription_id) {
        let canceled = false;
        if (stripe && (ent.status === 'active' || ent.status === 'trialing' || ent.status === 'past_due')) {
          try {
            await stripe.subscriptions.cancel(ent.external_subscription_id);
            canceled = true;
          } catch {
            canceled = false;
          }
        }
        subscriptionGuidance.push({
          source: 'stripe',
          actionTaken: canceled ? 'canceled_automatically' : 'check_billing_receipt',
          message: canceled
            ? 'Your Stripe Overture Pro subscription was canceled immediately.'
            : 'If you had an active Stripe subscription, please check your Stripe email receipt or contact support.',
        });
      } else if (ent.source === 'apple' && (ent.status === 'active' || ent.status === 'trialing')) {
        subscriptionGuidance.push({
          source: 'apple',
          actionTaken: 'requires_app_store_cancellation',
          message:
            'Apple App Store subscriptions are billed by Apple and must be canceled in iPhone/iPad Settings > Apple Account > Subscriptions.',
          manageUrl: 'https://apps.apple.com/account/subscriptions',
        });
      }
    }

    await ctx.db.transaction(async tx => {
      await tx.query(`DELETE FROM users WHERE id = $1`, [user.id]);
    });

    clearSessionCookies(c);

    return c.json({
      ok: true,
      deletedUserId: user.id,
      subscriptionGuidance,
    });
  });

  return app;
}
