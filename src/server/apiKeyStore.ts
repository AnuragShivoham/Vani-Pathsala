import crypto from 'crypto';
import { createPool } from '../db/index.ts';
import type { ApiKeyMode, ApiKeyProvider, ApiKeyProviderStatus } from '../shared/types.ts';

export const API_KEY_PROVIDERS: ApiKeyProvider[] = [
  'gemini',
  'deepgram',
  'json2video',
  'shotstack',
];

const PROVIDER_META: Record<
  ApiKeyProvider,
  { label: string; description: string; envVar: string }
> = {
  gemini: {
    label: 'Gemini API Key',
    description: 'AI current-affairs search, MCQ generation, and Gemini TTS fallback.',
    envVar: 'GEMINI_API_KEY',
  },
  deepgram: {
    label: 'Deepgram API Key',
    description: 'Fast Hindi (Flux) and English (Aura-2) voice narration.',
    envVar: 'DEEPGRAM_API_KEY',
  },
  json2video: {
    label: 'JSON2Video API Key',
    description: 'Primary cloud video renderer with Azure voices.',
    envVar: 'JSON2VIDEO_API_KEY',
  },
  shotstack: {
    label: 'Shotstack API Key',
    description: 'Cloud 60s chunk video renderer and automatic JSON2Video fallback.',
    envVar: 'SHOTSTACK_API_KEY',
  },
};

export interface StoredProviderEntry {
  mode: ApiKeyMode;
  encryptedKey?: string;
  hint?: string;
}

export type StoredUserApiKeyConfig = Partial<Record<ApiKeyProvider, StoredProviderEntry>>;

export interface ResolvedApiKeys {
  gemini?: string;
  deepgram?: string;
  json2video?: string;
  shotstack?: string;
}

let ephemeralFallbackSecret: Buffer | null = null;
let tableReadyPromise: Promise<void> | null = null;

function getEncryptionKey(): Buffer {
  const seed =
    process.env.API_KEY_ENCRYPTION_SECRET?.trim() ||
    process.env.SQL_PASSWORD?.trim() ||
    process.env.GEMINI_API_KEY?.trim();
  if (seed) {
    return crypto.createHash('sha256').update(seed, 'utf8').digest();
  }
  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = crypto.randomBytes(32);
  }
  return ephemeralFallbackSecret;
}

export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(payload: string): string | null {
  try {
    const parts = payload.split(':');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, dataB64] = parts;
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(ivB64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    const text = dec.toString('utf8').trim();
    return text || null;
  } catch {
    return null;
  }
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

export function getDefaultEnvKey(provider: ApiKeyProvider): string | undefined {
  const val = process.env[PROVIDER_META[provider].envVar]?.trim();
  return val || undefined;
}

export function resolveProviderKey(params: {
  mode?: ApiKeyMode;
  customKey?: string | null;
  defaultKey?: string | null;
}): { key?: string; source: 'custom' | 'default' | 'none' } {
  const custom = params.customKey?.trim() || undefined;
  const def = params.defaultKey?.trim() || undefined;
  const mode: ApiKeyMode = params.mode ?? 'default';
  if (mode === 'custom' && custom) {
    return { key: custom, source: 'custom' };
  }
  if (def) {
    return { key: def, source: 'default' };
  }
  return { key: undefined, source: 'none' };
}

async function ensureUserApiKeysTable(): Promise<void> {
  if (!tableReadyPromise) {
    tableReadyPromise = (async () => {
      const pool = createPool();
      await pool.query(`
        CREATE TABLE IF NOT EXISTS user_api_keys (
          id SERIAL PRIMARY KEY,
          user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
          config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
    })().catch((err) => {
      tableReadyPromise = null;
      throw err;
    });
  }
  return tableReadyPromise;
}

async function readStoredConfig(userId: number): Promise<StoredUserApiKeyConfig> {
  await ensureUserApiKeysTable();
  const pool = createPool();
  const res = await pool.query<{ config_json: StoredUserApiKeyConfig }>(
    'SELECT config_json FROM user_api_keys WHERE user_id = $1 LIMIT 1',
    [userId],
  );
  return res.rows[0]?.config_json ?? {};
}

async function writeStoredConfig(userId: number, config: StoredUserApiKeyConfig): Promise<void> {
  await ensureUserApiKeysTable();
  const pool = createPool();
  await pool.query(
    `INSERT INTO user_api_keys (user_id, config_json, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (user_id)
     DO UPDATE SET config_json = EXCLUDED.config_json, updated_at = NOW()`,
    [userId, JSON.stringify(config)],
  );
}

export function buildProviderStatuses(config: StoredUserApiKeyConfig): ApiKeyProviderStatus[] {
  return API_KEY_PROVIDERS.map((provider) => {
    const meta = PROVIDER_META[provider];
    const entry = config[provider];
    const mode: ApiKeyMode = entry?.mode === 'custom' ? 'custom' : 'default';
    const customDecrypted = entry?.encryptedKey ? decryptSecret(entry.encryptedKey) : null;
    const hasCustomKey = Boolean(customDecrypted);
    const defaultKey = getDefaultEnvKey(provider);
    const hasDefault = Boolean(defaultKey);
    const resolved = resolveProviderKey({
      mode,
      customKey: customDecrypted,
      defaultKey,
    });

    return {
      provider,
      label: meta.label,
      description: meta.description,
      envVar: meta.envVar,
      mode,
      hasDefault,
      hasCustomKey,
      maskedHint: hasCustomKey ? entry?.hint || '••••' : null,
      effectiveSource: resolved.source,
    };
  });
}

export async function getUserApiKeyStatuses(userId: number): Promise<ApiKeyProviderStatus[]> {
  const config = await readStoredConfig(userId);
  return buildProviderStatuses(config);
}

export async function updateUserApiKeys(
  userId: number,
  updates: Partial<
    Record<ApiKeyProvider, { mode?: ApiKeyMode; apiKey?: string; clear?: boolean }>
  >,
): Promise<ApiKeyProviderStatus[]> {
  const current = await readStoredConfig(userId);
  const next: StoredUserApiKeyConfig = { ...current };

  for (const provider of API_KEY_PROVIDERS) {
    const patch = updates[provider];
    if (!patch) continue;

    const existing = next[provider] ?? { mode: 'default' };
    let mode: ApiKeyMode =
      patch.mode === 'custom' || patch.mode === 'default' ? patch.mode : existing.mode;
    let encryptedKey = existing.encryptedKey;
    let hint = existing.hint;

    if (patch.clear) {
      encryptedKey = undefined;
      hint = undefined;
      mode = 'default';
    } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      const clean = patch.apiKey.trim();
      encryptedKey = encryptSecret(clean);
      hint = maskApiKey(clean);
      if (!patch.mode) {
        mode = 'custom';
      }
    }

    next[provider] = {
      mode,
      ...(encryptedKey ? { encryptedKey, hint } : {}),
    };
  }

  await writeStoredConfig(userId, next);
  return buildProviderStatuses(next);
}

export async function resolveEffectiveApiKeysForUser(
  userId?: number | null,
): Promise<ResolvedApiKeys> {
  const stored = userId ? await readStoredConfig(userId) : {};
  const result: ResolvedApiKeys = {};

  for (const provider of API_KEY_PROVIDERS) {
    const entry = stored[provider];
    const customDecrypted = entry?.encryptedKey ? decryptSecret(entry.encryptedKey) : null;
    const { key } = resolveProviderKey({
      mode: entry?.mode ?? 'default',
      customKey: customDecrypted,
      defaultKey: getDefaultEnvKey(provider),
    });
    result[provider] = key;
  }

  return result;
}
