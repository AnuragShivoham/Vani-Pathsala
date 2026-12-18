import crypto from 'crypto';
import fs from 'fs';

const firebaseConfig = JSON.parse(
  fs.readFileSync(new URL('../../firebase-applet-config.json', import.meta.url), 'utf8'),
) as { projectId: string };

const GOOGLE_CERT_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface DecodedIdToken {
  uid: string;
  sub: string;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
  auth_time?: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

interface CertCache {
  certs: Record<string, string>;
  expiresAtMs: number;
}

let certCache: CertCache | null = null;

function decodeBase64UrlJson<T>(segment: string): T {
  const jsonStr = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(jsonStr) as T;
}

export function verifyFirebaseIdTokenWithCerts(
  token: string,
  certs: Record<string, string>,
  projectId: string,
  nowSec = Math.floor(Date.now() / 1000),
): DecodedIdToken {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Firebase ID token must have 3 JWT segments.');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Firebase ID token has unsupported alg or missing kid.');
  }

  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error(`No matching Firebase public certificate for kid "${header.kid}".`);
  }

  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = Buffer.from(sigB64, 'base64url');
  const ok = crypto.verify('RSA-SHA256', signingInput, certPem, signature);
  if (!ok) {
    throw new Error('Firebase ID token signature verification failed.');
  }

  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId) {
    throw new Error('Firebase ID token has incorrect audience.');
  }
  if (payload.iss !== expectedIssuer) {
    throw new Error('Firebase ID token has incorrect issuer.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 128) {
    throw new Error('Firebase ID token has invalid subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token iat is in the future.');
  }
  if (
    payload.auth_time !== undefined &&
    (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + 300)
  ) {
    throw new Error('Firebase ID token auth_time is in the future.');
  }

  return {
    ...payload,
    uid: payload.sub,
    sub: payload.sub,
    aud: payload.aud,
    iss: payload.iss,
    exp: payload.exp,
    iat: payload.iat,
    auth_time: typeof payload.auth_time === 'number' ? payload.auth_time : undefined,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    email_verified: typeof payload.email_verified === 'boolean' ? payload.email_verified : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}

async function fetchGoogleCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAtMs > now) {
    return certCache.certs;
  }

  const res = await fetch(GOOGLE_CERT_URL, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public keys (HTTP ${res.status}).`);
  }

  const certs = (await res.json()) as Record<string, string>;
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.max(60, parseInt(maxAgeMatch[1], 10)) : 3600;
  certCache = { certs, expiresAtMs: now + ttlSec * 1000 };
  return certs;
}

export const adminAuth = {
  async verifyIdToken(token: string): Promise<DecodedIdToken> {
    if (!token || typeof token !== 'string') {
      throw new Error('Missing Firebase ID token.');
    }
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new Error('Malformed Firebase ID token.');
    }
    const header = decodeBase64UrlJson<{ kid?: string }>(parts[0]);
    let certs = await fetchGoogleCerts(false);
    if (header.kid && !certs[header.kid]) {
      certs = await fetchGoogleCerts(true);
    }
    return verifyFirebaseIdTokenWithCerts(token, certs, firebaseConfig.projectId);
  },
};
