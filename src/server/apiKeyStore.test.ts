import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProviderStatuses,
  decryptSecret,
  encryptSecret,
  maskApiKey,
  resolveProviderKey,
} from './apiKeyStore.ts';

test('encryptSecret and decryptSecret roundtrip and reject tampered ciphertext', () => {
  const original = 'sk-test-secret-api-key-987654321';
  const encrypted = encryptSecret(original);
  assert.notEqual(encrypted, original);
  assert.equal(decryptSecret(encrypted), original);

  const parts = encrypted.split(':');
  assert.equal(parts.length, 3);
  const flippedChar = parts[2][0] === 'A' ? 'B' : 'A';
  const tampered = `${parts[0]}:${parts[1]}:${flippedChar}${parts[2].slice(1)}`;
  assert.equal(decryptSecret(tampered), null);
});

test('maskApiKey keeps only last 4 characters visible', () => {
  assert.equal(maskApiKey('AIzaSyD-secret-key-1234'), '••••1234');
  assert.equal(maskApiKey('abcd'), '••••');
});

test('resolveProviderKey handles default, custom, fallback to default, and missing states', () => {
  assert.deepEqual(
    resolveProviderKey({
      mode: 'custom',
      customKey: 'user-own-key',
      defaultKey: 'site-default-key',
    }),
    { key: 'user-own-key', source: 'custom' },
  );

  assert.deepEqual(
    resolveProviderKey({
      mode: 'default',
      customKey: 'user-own-key',
      defaultKey: 'site-default-key',
    }),
    { key: 'site-default-key', source: 'default' },
  );

  assert.deepEqual(
    resolveProviderKey({
      mode: 'custom',
      customKey: '',
      defaultKey: 'site-default-key',
    }),
    { key: 'site-default-key', source: 'default' },
  );

  assert.deepEqual(
    resolveProviderKey({
      mode: 'default',
      customKey: null,
      defaultKey: null,
    }),
    { key: undefined, source: 'none' },
  );
});

test('buildProviderStatuses never exposes raw decrypted secrets and marks active source accurately', () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'site-gemini-default-key-9999';
  try {
    const encryptedUserDeepgram = encryptSecret('dg-user-secret-7788');
    const statuses = buildProviderStatuses({
      gemini: { mode: 'default' },
      deepgram: {
        mode: 'custom',
        encryptedKey: encryptedUserDeepgram,
        hint: '••••7788',
      },
    });

    const gemini = statuses.find((s) => s.provider === 'gemini');
    assert.ok(gemini);
    assert.equal(gemini.effectiveSource, 'default');
    assert.equal(gemini.hasDefault, true);
    assert.equal(gemini.hasCustomKey, false);

    const deepgram = statuses.find((s) => s.provider === 'deepgram');
    assert.ok(deepgram);
    assert.equal(deepgram.effectiveSource, 'custom');
    assert.equal(deepgram.hasCustomKey, true);
    assert.equal(deepgram.maskedHint, '••••7788');
    assert.equal(JSON.stringify(statuses).includes('dg-user-secret-7788'), false);
    assert.equal(JSON.stringify(statuses).includes('site-gemini-default-key-9999'), false);
  } finally {
    if (prevGemini === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = prevGemini;
    }
  }
});
