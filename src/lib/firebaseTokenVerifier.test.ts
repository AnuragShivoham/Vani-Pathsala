import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { verifyFirebaseIdTokenWithCerts } from './firebase-admin.ts';

function generateSelfSignedCertPair(): { privateKeyPem: string; certPem: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-jwt-test-'));
  try {
    const keyPath = path.join(dir, 'key.pem');
    const certPath = path.join(dir, 'cert.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-subj',
        '/CN=firebase-test',
      ],
      { stdio: 'ignore' },
    );
    return {
      privateKeyPem: fs.readFileSync(keyPath, 'utf8'),
      certPem: fs.readFileSync(certPath, 'utf8'),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function signRs256Jwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKeyPem: string,
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`, 'utf8'), privateKeyPem);
  return `${h}.${p}.${sig.toString('base64url')}`;
}

test('verifyFirebaseIdTokenWithCerts accepts a valid RS256 Firebase token and extracts uid/email/name', () => {
  const { privateKeyPem, certPem } = generateSelfSignedCertPair();
  const projectId = 'quiz-studio-prod';
  const nowSec = 1_750_000_000;
  const token = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-1', typ: 'JWT' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user-uid-123',
      iat: nowSec - 60,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
      email: 'creator@example.com',
      email_verified: true,
      name: 'Quiz Creator',
    },
    privateKeyPem,
  );

  const decoded = verifyFirebaseIdTokenWithCerts(token, { 'kid-1': certPem }, projectId, nowSec);
  assert.equal(decoded.uid, 'user-uid-123');
  assert.equal(decoded.email, 'creator@example.com');
  assert.equal(decoded.name, 'Quiz Creator');
});

test('verifyFirebaseIdTokenWithCerts rejects expired, wrong-aud, wrong-iss, and tampered tokens', () => {
  const { privateKeyPem, certPem } = generateSelfSignedCertPair();
  const projectId = 'quiz-studio-prod';
  const nowSec = 1_750_000_000;
  const certs = { 'kid-1': certPem };

  const expiredToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-1' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-1',
      iat: nowSec - 7200,
      exp: nowSec - 1,
    },
    privateKeyPem,
  );
  assert.throws(
    () => verifyFirebaseIdTokenWithCerts(expiredToken, certs, projectId, nowSec),
    /expired/i,
  );

  const wrongAudToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-1' },
    {
      aud: 'other-project',
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-1',
      iat: nowSec - 10,
      exp: nowSec + 300,
    },
    privateKeyPem,
  );
  assert.throws(
    () => verifyFirebaseIdTokenWithCerts(wrongAudToken, certs, projectId, nowSec),
    /audience/i,
  );

  const wrongIssToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-1' },
    {
      aud: projectId,
      iss: 'https://evil.example.com',
      sub: 'uid-1',
      iat: nowSec - 10,
      exp: nowSec + 300,
    },
    privateKeyPem,
  );
  assert.throws(
    () => verifyFirebaseIdTokenWithCerts(wrongIssToken, certs, projectId, nowSec),
    /issuer/i,
  );

  const validToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-1' },
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-1',
      iat: nowSec - 10,
      exp: nowSec + 300,
    },
    privateKeyPem,
  );
  const [h, p, s] = validToken.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'admin-override',
      iat: nowSec - 10,
      exp: nowSec + 300,
    }),
  ).toString('base64url');
  assert.throws(
    () => verifyFirebaseIdTokenWithCerts(`${h}.${tamperedPayload}.${s}`, certs, projectId, nowSec),
    /signature/i,
  );
});
