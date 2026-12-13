import { X509Certificate, verify } from 'node:crypto';
import { APPLE_PRODUCT_IDS } from './entitlements';

export const APPLE_ROOT_CA_G3_SHA256 =
  '63343ABFB89A6A03EBB57E9B3F5FA7BE7C4F5C756F3017B3A8C488C3653E9179';

const VALID_PRODUCT_IDS = new Set<string>(Object.values(APPLE_PRODUCT_IDS));

export interface VerifiedAppleTransaction {
  bundleId: string;
  productId: string;
  transactionId: string;
  originalTransactionId: string;
  expiresDate: number | null;
  revocationDate: number | null;
  environment: string;
}

export interface VerifiedAppleNotification {
  notificationType: string;
  subtype: string | null;
  notificationUUID: string;
  environment: string;
  transaction: VerifiedAppleTransaction | null;
}

export function verifyAppleJwsEnvelope<T>(
  jws: string,
  options?: { trustedRootFingerprints?: string[] }
): T {
  const parts = jws.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid Apple StoreKit JWS format.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) {
    throw new Error('Invalid Apple StoreKit JWS format.');
  }

  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
    alg?: string;
    x5c?: string[];
  };
  if (header.alg !== 'ES256' || !Array.isArray(header.x5c) || header.x5c.length < 2) {
    throw new Error('Invalid Apple StoreKit JWS header or certificate chain.');
  }

  const certs = header.x5c.map(derB64 => new X509Certificate(Buffer.from(derB64, 'base64')));
  for (let i = 0; i < certs.length - 1; i++) {
    const leaf = certs[i];
    const issuer = certs[i + 1];
    if (!leaf || !issuer || !leaf.verify(issuer.publicKey)) {
      throw new Error('Apple StoreKit certificate chain verification failed.');
    }
  }

  const rootCert = certs[certs.length - 1];
  const leafCert = certs[0];
  if (!rootCert || !leafCert) {
    throw new Error('Apple StoreKit certificate chain is empty.');
  }

  const rootFingerprint = rootCert.fingerprint256.replace(/:/g, '').toUpperCase();
  const trustedRoots = new Set(
    (options?.trustedRootFingerprints && options.trustedRootFingerprints.length > 0
      ? options.trustedRootFingerprints
      : [APPLE_ROOT_CA_G3_SHA256]
    ).map(fp => fp.replace(/:/g, '').toUpperCase())
  );

  if (!trustedRoots.has(rootFingerprint)) {
    throw new Error('Apple StoreKit transaction is not anchored to Apple Root CA - G3.');
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(sigB64, 'base64url');
  const sigValid = verify(
    'sha256',
    signingInput,
    { key: leafCert.publicKey, dsaEncoding: 'ieee-p1363' },
    signature
  );
  if (!sigValid) {
    throw new Error('Invalid Apple StoreKit JWS signature.');
  }

  return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as T;
}

export function verifyAppleStoreKitJws(
  jws: string,
  options?: {
    expectedBundleId?: string;
    trustedRootFingerprints?: string[];
    allowRevoked?: boolean;
  }
): VerifiedAppleTransaction {
  const payload = verifyAppleJwsEnvelope<{
    bundleId?: string;
    productId?: string;
    transactionId?: string;
    originalTransactionId?: string;
    expiresDate?: number;
    revocationDate?: number | null;
    environment?: string;
  }>(jws, options);

  const expectedBundle = options?.expectedBundleId || 'com.cmcgrowth.overture';
  if (payload.bundleId !== expectedBundle) {
    throw new Error(`Unexpected Apple bundleId: ${payload.bundleId || 'missing'}`);
  }
  if (!payload.productId || !VALID_PRODUCT_IDS.has(payload.productId)) {
    throw new Error(`Unsupported Apple productId: ${payload.productId || 'missing'}`);
  }
  if (!payload.transactionId || typeof payload.transactionId !== 'string') {
    throw new Error('Apple StoreKit transaction missing transactionId.');
  }
  if (payload.revocationDate && !options?.allowRevoked) {
    throw new Error('Apple StoreKit transaction has been revoked.');
  }

  return {
    bundleId: payload.bundleId,
    productId: payload.productId,
    transactionId: payload.transactionId,
    originalTransactionId: payload.originalTransactionId || payload.transactionId,
    expiresDate: typeof payload.expiresDate === 'number' ? payload.expiresDate : null,
    revocationDate: typeof payload.revocationDate === 'number' ? payload.revocationDate : null,
    environment: payload.environment || 'Production',
  };
}

export function verifyAppleNotificationPayload(
  signedPayload: string,
  options?: {
    expectedBundleId?: string;
    trustedRootFingerprints?: string[];
  }
): VerifiedAppleNotification {
  const outer = verifyAppleJwsEnvelope<{
    notificationType?: string;
    subtype?: string;
    notificationUUID?: string;
    data?: {
      bundleId?: string;
      environment?: string;
      signedTransactionInfo?: string;
    };
  }>(signedPayload, options);

  if (!outer.notificationType || !outer.notificationUUID) {
    throw new Error('Invalid Apple notification payload.');
  }

  const expectedBundle = options?.expectedBundleId || 'com.cmcgrowth.overture';
  if (outer.data?.bundleId && outer.data.bundleId !== expectedBundle) {
    throw new Error(`Unexpected Apple notification bundleId: ${outer.data.bundleId}`);
  }

  const transaction = outer.data?.signedTransactionInfo
    ? verifyAppleStoreKitJws(outer.data.signedTransactionInfo, {
        expectedBundleId: expectedBundle,
        trustedRootFingerprints: options?.trustedRootFingerprints,
        allowRevoked: true,
      })
    : null;

  return {
    notificationType: outer.notificationType,
    subtype: outer.subtype ?? null,
    notificationUUID: outer.notificationUUID,
    environment: outer.data?.environment || transaction?.environment || 'Production',
    transaction,
  };
}
