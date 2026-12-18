import { extractErrorMessage, isRateLimitError } from './geminiErrorUtils.ts';

const NETWORK_ERROR_PATTERNS = [
  'econnreset',
  'enotfound',
  'eai_again',
  'econnrefused',
  'etimedout',
  'ehostunreach',
  'enetunreach',
  'epipe',
  'und_err_connect_timeout',
  'und_err_socket',
  'und_err_headers_timeout',
  'fetch failed',
  'failed to fetch',
  'network error',
  'networkerror',
  'network timeout',
  'aborted due to timeout',
  'operation timed out',
  'socket hang up',
  'connection reset',
  'connection closed',
  'connection refused',
  'getaddrinfo',
  'dns',
  'offline',
  'err_internet_disconnected',
];

export function isNetworkError(error: unknown): boolean {
  if (!error) return false;
  if (isRateLimitError(error)) return false;

  const errObj = error as {
    name?: unknown;
    code?: unknown;
    status?: unknown;
    cause?: { code?: unknown; message?: unknown; name?: unknown };
  };

  if (errObj.name === 'TimeoutError' || errObj.cause?.name === 'TimeoutError') {
    return true;
  }

  const status = typeof errObj.status === 'number' ? errObj.status : null;
  if (status === 502 || status === 503 || status === 504) {
    return true;
  }

  const parts = [
    extractErrorMessage(error),
    typeof errObj.code === 'string' ? errObj.code : '',
    typeof errObj.cause?.code === 'string' ? errObj.cause.code : '',
    typeof errObj.cause?.message === 'string' ? errObj.cause.message : '',
  ]
    .join(' ')
    .toLowerCase();

  return NETWORK_ERROR_PATTERNS.some((pattern) => parts.includes(pattern));
}

export async function probeConnectivity(
  probeUrl = 'https://generativelanguage.googleapis.com',
  timeoutMs = 4000,
): Promise<boolean> {
  try {
    await fetch(probeUrl, {
      method: 'HEAD',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return true;
  } catch {
    return false;
  }
}

export interface WaitForConnectivityOptions {
  probeUrl?: string;
  checkIntervalMs?: number;
  maxIntervalMs?: number;
  maxWaitMs?: number;
  probeFn?: () => Promise<boolean>;
  sleepFn?: (ms: number) => Promise<void>;
  onWaiting?: (attempt: number, elapsedMs: number) => Promise<void> | void;
  onResumed?: (elapsedMs: number) => Promise<void> | void;
}

export async function waitForConnectivity(
  options: WaitForConnectivityOptions = {},
): Promise<{ attempts: number; elapsedMs: number }> {
  const baseInterval = Math.max(200, options.checkIntervalMs ?? 4000);
  const maxInterval = Math.max(baseInterval, options.maxIntervalMs ?? 12000);
  const maxWaitMs = options.maxWaitMs ?? 30 * 60 * 1000; // 30 minutes default
  const probe =
    options.probeFn ?? (() => probeConnectivity(options.probeUrl));
  const sleep =
    options.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  const startedAt = Date.now();
  let attempt = 0;

  while (true) {
    attempt++;
    const elapsedMs = Date.now() - startedAt;
    if (options.onWaiting) {
      await options.onWaiting(attempt, elapsedMs);
    }

    const intervalMs = Math.min(maxInterval, baseInterval + Math.min(attempt - 1, 4) * 1500);
    await sleep(intervalMs);

    const isOnline = await probe();
    if (isOnline) {
      const totalElapsed = Date.now() - startedAt;
      if (options.onResumed) {
        await options.onResumed(totalElapsed);
      }
      return { attempts: attempt, elapsedMs: totalElapsed };
    }

    if (Date.now() - startedAt >= maxWaitMs) {
      throw new Error(
        'Internet connection remained unavailable for over 30 minutes. Reconnect and click Retry to resume from the last checkpoint.',
      );
    }
  }
}

export interface NetworkAutoResumeOptions {
  probeUrl?: string;
  maxResumes?: number;
  checkIntervalMs?: number;
  maxWaitMs?: number;
  probeFn?: () => Promise<boolean>;
  sleepFn?: (ms: number) => Promise<void>;
  onPause?: (error: unknown, attempt: number, elapsedMs: number) => Promise<void> | void;
  onResume?: (elapsedMs: number) => Promise<void> | void;
}

export async function withNetworkAutoResume<T>(
  fn: () => Promise<T>,
  options: NetworkAutoResumeOptions = {},
): Promise<T> {
  const maxResumes = options.maxResumes ?? 20;
  let resumeCount = 0;

  while (true) {
    try {
      return await fn();
    } catch (error: unknown) {
      if (!isNetworkError(error) || resumeCount >= maxResumes) {
        throw error;
      }
      resumeCount++;
      await waitForConnectivity({
        probeUrl: options.probeUrl,
        checkIntervalMs: options.checkIntervalMs,
        maxWaitMs: options.maxWaitMs,
        probeFn: options.probeFn,
        sleepFn: options.sleepFn,
        onWaiting: async (attempt, elapsedMs) => {
          if (options.onPause) {
            await options.onPause(error, attempt, elapsedMs);
          }
        },
        onResumed: async (elapsedMs) => {
          if (options.onResume) {
            await options.onResume(elapsedMs);
          }
        },
      });
    }
  }
}
