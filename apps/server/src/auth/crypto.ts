import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  randomInt,
  timingSafeEqual,
  verify,
} from 'node:crypto';

export interface AccessTokenClaims {
  sub: string;
  email: string;
  role: 'user' | 'admin';
  iat: number;
  exp: number;
}

export interface JwkKey {
  kid?: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

export interface VerifiedAppleClaims {
  sub: string;
  email?: string;
  emailVerified: boolean;
  isPrivateEmail: boolean;
}

export interface VerifiedGoogleClaims {
  sub: string;
  email?: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

export function generateResetCode(): string {
  return String(randomInt(100000, 1000000));
}

export interface OAuthStatePayload {
  nonce: string;
  issuedAt: number;
  next?: string;
  client?: 'web' | 'ios';
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, {
    algorithm: 'argon2id',
  });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!hash) return false;
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    return false;
  }
}

export function signAccessToken(
  payload: { sub: string; email: string; role: 'user' | 'admin' },
  secret: string,
  ttlSeconds: number,
  nowMs = Date.now()
): string {
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), 'utf8').toString(
    'base64url'
  );
  const payloadB64 = Buffer.from(
    JSON.stringify({
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
      iat,
      exp,
    }),
    'utf8'
  ).toString('base64url');

  const sig = createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest('base64url');
  return `${headerB64}.${payloadB64}.${sig}`;
}

export function verifyAccessToken(
  token: string,
  secret: string,
  nowMs = Date.now()
): AccessTokenClaims | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  try {
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;

    const expectedSig = createHmac('sha256', secret)
      .update(`${headerB64}.${payloadB64}`)
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length || !timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }

    const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<
      AccessTokenClaims
    >;
    const nowSec = Math.floor(nowMs / 1000);
    if (
      typeof claims.sub !== 'string' ||
      typeof claims.email !== 'string' ||
      (claims.role !== 'user' && claims.role !== 'admin') ||
      typeof claims.exp !== 'number' ||
      typeof claims.iat !== 'number' ||
      claims.exp <= nowSec
    ) {
      return null;
    }

    return claims as AccessTokenClaims;
  } catch {
    return null;
  }
}

export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function encodeOAuthState(payload: OAuthStatePayload, secret: string): string {
  const dataB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(dataB64).digest('base64url');
  return `${dataB64}.${sig}`;
}

export function verifyOAuthState(
  state: string,
  expectedCookieNonce: string,
  secret: string,
  maxAgeMs = 10 * 60_000
): OAuthStatePayload | null {
  const parts = state.split('.');
  if (parts.length !== 2) return null;
  const [dataB64, sigB64] = parts;
  if (!dataB64 || !sigB64 || !secret || !expectedCookieNonce) return null;

  try {
    const expectedSig = createHmac('sha256', secret).update(dataB64).digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length || !timingSafeEqual(expectedSig, providedSig)) {
      return null;
    }
    const payload = JSON.parse(
      Buffer.from(dataB64, 'base64url').toString('utf8')
    ) as OAuthStatePayload;
    if (
      typeof payload.nonce !== 'string' ||
      payload.nonce !== expectedCookieNonce ||
      typeof payload.issuedAt !== 'number' ||
      Date.now() - payload.issuedAt > maxAgeMs
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

const jwksCache = new Map<string, { keys: JwkKey[]; fetchedAt: number }>();

async function fetchJwks(url: string, forceRefresh = false): Promise<JwkKey[]> {
  const cached = jwksCache.get(url);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 3600_000) {
    return cached.keys;
  }

  const res = await fetch(url, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch JWKS from ${url} (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { keys?: JwkKey[] };
  if (!Array.isArray(data.keys) || data.keys.length === 0) {
    throw new Error(`JWKS response from ${url} contained no keys`);
  }
  jwksCache.set(url, { keys: data.keys, fetchedAt: Date.now() });
  return data.keys;
}

async function verifyRs256JwtWithJwks<T extends Record<string, unknown>>(params: {
  token: string;
  jwksUrl: string;
  jwksProvider?: (forceRefresh: boolean) => Promise<JwkKey[]>;
}): Promise<T> {
  const parts = params.token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    throw new Error('Malformed JWT token.');
  }

  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    kid?: string;
    alg?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token algorithm or missing key ID.');
  }

  const loadKeys = params.jwksProvider
    ? params.jwksProvider
    : (force: boolean) => fetchJwks(params.jwksUrl, force);

  let keys = await loadKeys(false);
  let jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) {
    keys = await loadKeys(true);
    jwk = keys.find(k => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error('Matching signing key not found.');
  }

  const publicKey = createPublicKey({ key: jwk, format: 'jwk' });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(sigB64, 'base64url');
  if (!verify('RSA-SHA256', signingInput, publicKey, signature)) {
    throw new Error('Invalid token signature.');
  }

  return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as T;
}

export async function verifyAppleIdentityToken(
  identityToken: string,
  allowedAudiences: string[],
  options?: { jwksProvider?: (forceRefresh: boolean) => Promise<JwkKey[]>; nowMs?: number }
): Promise<VerifiedAppleClaims> {
  const payload = await verifyRs256JwtWithJwks<{
    iss?: string;
    aud?: string;
    exp?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    is_private_email?: boolean | string;
  }>({
    token: identityToken,
    jwksUrl: 'https://appleid.apple.com/auth/keys',
    jwksProvider: options?.jwksProvider,
  });

  if (payload.iss !== 'https://appleid.apple.com') {
    throw new Error('Invalid Apple token issuer.');
  }
  if (!payload.aud || !allowedAudiences.includes(payload.aud)) {
    throw new Error(`Unexpected Apple token audience: ${payload.aud || 'missing'}`);
  }

  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  if (!payload.exp || payload.exp < nowSec - 60) {
    throw new Error('Apple identity token has expired.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Apple identity token missing subject.');
  }

  return {
    sub: payload.sub,
    email: payload.email ? payload.email.trim().toLowerCase() : undefined,
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
    isPrivateEmail: payload.is_private_email === true || payload.is_private_email === 'true',
  };
}

export async function verifyGoogleIdToken(
  idToken: string,
  allowedAudiences: string[],
  options?: { jwksProvider?: (forceRefresh: boolean) => Promise<JwkKey[]>; nowMs?: number }
): Promise<VerifiedGoogleClaims> {
  const payload = await verifyRs256JwtWithJwks<{
    iss?: string;
    aud?: string;
    exp?: number;
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    name?: string;
    picture?: string;
  }>({
    token: idToken,
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
    jwksProvider: options?.jwksProvider,
  });

  if (
    payload.iss !== 'https://accounts.google.com' &&
    payload.iss !== 'accounts.google.com'
  ) {
    throw new Error('Invalid Google token issuer.');
  }
  if (allowedAudiences.length > 0 && (!payload.aud || !allowedAudiences.includes(payload.aud))) {
    throw new Error(`Unexpected Google token audience: ${payload.aud || 'missing'}`);
  }

  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  if (!payload.exp || payload.exp < nowSec - 60) {
    throw new Error('Google ID token has expired.');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Google ID token missing subject.');
  }

  return {
    sub: payload.sub,
    email: payload.email ? payload.email.trim().toLowerCase() : undefined,
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
    name: typeof payload.name === 'string' ? payload.name.trim() : undefined,
    picture:
      typeof payload.picture === 'string' && payload.picture.startsWith('https://')
        ? payload.picture.trim()
        : undefined,
  };
}
