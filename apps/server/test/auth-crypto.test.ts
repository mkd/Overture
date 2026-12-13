import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, test } from 'bun:test';
import {
  generateRefreshToken,
  hashPassword,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from '../src/auth/crypto';
import { verifyAppleStoreKitJws } from '../src/billing/apple-jws';
import { APPLE_PRODUCT_IDS } from '../src/billing/entitlements';

function generateSelfSignedEs256CertPair() {
  // Use OpenSSL in /tmp to build a valid Root CA -> Leaf X.509 ES256 chain for JWS verification testing
  const tmpDir = `/tmp/overture-test-cert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  Bun.spawnSync(['mkdir', '-p', tmpDir]);

  const rootKeyPath = `${tmpDir}/root.key`;
  const rootCertPath = `${tmpDir}/root.pem`;
  const leafKeyPath = `${tmpDir}/leaf.key`;
  const leafCsrPath = `${tmpDir}/leaf.csr`;
  const leafCertPath = `${tmpDir}/leaf.pem`;

  Bun.spawnSync(['openssl', 'ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', rootKeyPath]);
  Bun.spawnSync([
    'openssl',
    'req',
    '-x509',
    '-new',
    '-key',
    rootKeyPath,
    '-sha256',
    '-days',
    '2',
    '-subj',
    '/CN=Test Apple Root CA',
    '-out',
    rootCertPath,
  ]);
  Bun.spawnSync(['openssl', 'ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', leafKeyPath]);
  Bun.spawnSync([
    'openssl',
    'req',
    '-new',
    '-key',
    leafKeyPath,
    '-subj',
    '/CN=Test StoreKit Leaf',
    '-out',
    leafCsrPath,
  ]);
  Bun.spawnSync([
    'openssl',
    'x509',
    '-req',
    '-in',
    leafCsrPath,
    '-CA',
    rootCertPath,
    '-CAkey',
    rootKeyPath,
    '-CAcreateserial',
    '-out',
    leafCertPath,
    '-days',
    '2',
    '-sha256',
  ]);

  const rootCertDer = Bun.spawnSync(['openssl', 'x509', '-in', rootCertPath, '-outform', 'DER']).stdout;
  const leafCertDer = Bun.spawnSync(['openssl', 'x509', '-in', leafCertPath, '-outform', 'DER']).stdout;
  const leafPrivPem = Bun.spawnSync(['cat', leafKeyPath]).stdout.toString();
  const rootFingerprint = Bun.spawnSync([
    'openssl',
    'x509',
    '-in',
    rootCertPath,
    '-noout',
    '-fingerprint',
    '-sha256',
  ])
    .stdout.toString()
    .replace(/^.*=/, '')
    .replace(/:/g, '')
    .trim()
    .toUpperCase();

  Bun.spawnSync(['rm', '-rf', tmpDir]);

  return {
    rootCertB64: Buffer.from(rootCertDer).toString('base64'),
    leafCertB64: Buffer.from(leafCertDer).toString('base64'),
    leafPrivPem,
    rootFingerprint,
  };
}

function buildEs256X5cJws(params: {
  payload: Record<string, unknown>;
  x5c: string[];
  privateKeyPem: string;
}): string {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: 'ES256', x5c: params.x5c }),
    'utf8'
  ).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(params.payload), 'utf8').toString('base64url');
  const sig = sign(
    'sha256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    { key: params.privateKeyPem, dsaEncoding: 'ieee-p1363' }
  ).toString('base64url');
  return `${headerB64}.${payloadB64}.${sig}`;
}

describe('Auth crypto & Apple StoreKit JWS verification', () => {
  test('hashes and verifies passwords via Argon2id', async () => {
    const hash = await hashPassword('QuietMastery2026!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword('QuietMastery2026!', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword', hash)).toBe(false);
  });

  test('signs, verifies, and rejects tampered/expired HS256 JWTs', () => {
    const now = 1_700_000_000_000;
    const token = signAccessToken(
      { sub: 'user-123', email: 'gm@overture.chess', role: 'user' },
      'super-secret-key',
      900,
      now
    );

    const verified = verifyAccessToken(token, 'super-secret-key', now + 10_000);
    expect(verified).not.toBeNull();
    expect(verified!.sub).toBe('user-123');
    expect(verified!.role).toBe('user');

    // Wrong secret
    expect(verifyAccessToken(token, 'wrong-secret', now + 10_000)).toBeNull();
    // Expired
    expect(verifyAccessToken(token, 'super-secret-key', now + 901_000)).toBeNull();
    // Tampered payload
    const parts = token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ sub: 'user-123', email: 'gm@overture.chess', role: 'admin', iat: 1, exp: 9999999999 })
    ).toString('base64url');
    expect(verifyAccessToken(`${parts[0]}.${tamperedPayload}.${parts[2]}`, 'super-secret-key', now)).toBeNull();
  });

  test('generates unique refresh tokens and deterministic SHA-256 hashes', () => {
    const t1 = generateRefreshToken();
    const t2 = generateRefreshToken();
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(40);
    expect(hashRefreshToken(t1)).toBe(hashRefreshToken(t1));
    expect(hashRefreshToken(t1)).toHaveLength(64);
  });

  test('verifies valid Apple StoreKit 2 x5c ES256 JWS and rejects invalid root/bundle/tampering', () => {
    const certs = generateSelfSignedEs256CertPair();
    const jws = buildEs256X5cJws({
      x5c: [certs.leafCertB64, certs.rootCertB64],
      privateKeyPem: certs.leafPrivPem,
      payload: {
        bundleId: 'com.cmcgrowth.overture',
        productId: APPLE_PRODUCT_IDS.PRO_MONTHLY,
        transactionId: 'tx_100001',
        originalTransactionId: 'orig_100001',
        expiresDate: Date.now() + 86_400_000,
        environment: 'Sandbox',
      },
    });

    const verified = verifyAppleStoreKitJws(jws, {
      expectedBundleId: 'com.cmcgrowth.overture',
      trustedRootFingerprints: [certs.rootFingerprint],
    });
    expect(verified.productId).toBe(APPLE_PRODUCT_IDS.PRO_MONTHLY);
    expect(verified.originalTransactionId).toBe('orig_100001');
    expect(verified.environment).toBe('Sandbox');

    // Wrong root fingerprint fails (e.g. default Apple Root CA G3)
    expect(() =>
      verifyAppleStoreKitJws(jws, { expectedBundleId: 'com.cmcgrowth.overture' })
    ).toThrow(/Apple Root CA/);

    // Wrong bundleId fails
    expect(() =>
      verifyAppleStoreKitJws(jws, {
        expectedBundleId: 'com.example.other',
        trustedRootFingerprints: [certs.rootFingerprint],
      })
    ).toThrow(/bundleId/);

    // Tampered payload fails signature check
    const [h, , s] = jws.split('.');
    const badPayload = Buffer.from(
      JSON.stringify({
        bundleId: 'com.cmcgrowth.overture',
        productId: APPLE_PRODUCT_IDS.PRO_YEARLY,
        transactionId: 'tx_hacked',
      })
    ).toString('base64url');
    expect(() =>
      verifyAppleStoreKitJws(`${h}.${badPayload}.${s}`, {
        expectedBundleId: 'com.cmcgrowth.overture',
        trustedRootFingerprints: [certs.rootFingerprint],
      })
    ).toThrow(/signature/);

    // Unrelated ES256 keypair also fails
    const otherKey = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({
      format: 'pem',
      type: 'pkcs8',
    }) as string;
    const forged = buildEs256X5cJws({
      x5c: [certs.leafCertB64, certs.rootCertB64],
      privateKeyPem: otherKey,
      payload: {
        bundleId: 'com.cmcgrowth.overture',
        productId: APPLE_PRODUCT_IDS.CREDITS_50,
        transactionId: 'tx_forged',
      },
    });
    expect(() =>
      verifyAppleStoreKitJws(forged, {
        expectedBundleId: 'com.cmcgrowth.overture',
        trustedRootFingerprints: [certs.rootFingerprint],
      })
    ).toThrow(/signature/);
  });
});
