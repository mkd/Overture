import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { HttpError, type ServerContext, type UserRow } from '../context';
import { verifyAccessToken } from './crypto';

export interface AuthVariables {
  user: UserRow;
}

export interface AuthEnv {
  Variables: AuthVariables;
}

export function extractBearerOrCookieToken(c: Context): string | null {
  const authHeader = c.req.header('authorization') ?? c.req.header('Authorization');
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  const cookieToken = getCookie(c, 'ov_access');
  return cookieToken?.trim() || null;
}

export async function resolveAuthUser(c: Context, ctx: ServerContext): Promise<UserRow | null> {
  const token = extractBearerOrCookieToken(c);
  if (!token) return null;

  const claims = verifyAccessToken(token, ctx.config.jwtSecret);
  if (!claims) return null;

  const res = await ctx.db.query<UserRow>(
    `SELECT id, email, password_hash, display_name, role, preferred_session_minutes,
            avatar_url, theme_pref, board_preset, piece_style, created_at, updated_at
     FROM users
     WHERE id = $1`,
    [claims.sub]
  );

  return res.rows[0] ?? null;
}

export function requireAuth(ctx: ServerContext): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const user = await resolveAuthUser(c, ctx);
    if (!user) {
      throw new HttpError(401, 'Authentication required.', 'UNAUTHORIZED');
    }
    c.set('user', user);
    await next();
  };
}
