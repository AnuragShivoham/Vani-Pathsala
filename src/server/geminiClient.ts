import { GoogleGenAI } from '@google/genai';
import {
  extractErrorMessage,
  formatGeminiError,
  isHardQuotaExhausted,
  isRateLimitError,
  parseRetryDelayMs,
} from './geminiErrorUtils.ts';
import {
  isNetworkError,
  waitForConnectivity,
  withNetworkAutoResume,
} from './networkResilience.ts';

export function createGeminiAi(apiKey?: string) {
  return new GoogleGenAI({
    apiKey: apiKey?.trim() || process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function createGeminiAudioAi(apiKey?: string) {
  return new GoogleGenAI({
    apiKey: apiKey?.trim() || process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export const ai = createGeminiAi();
export const audioAi = createGeminiAudioAi();

export interface RetryOptions<T = unknown> {
  attempts?: number;
  baseDelayMs?: number;
  waitOnNetworkLoss?: boolean;
  onRetryWait?: (delayMs: number, attempt: number, reason: string) => Promise<void> | void;
  onNetworkPause?: (attempt: number, elapsedMs: number) => Promise<void> | void;
  onNetworkResume?: (elapsedMs: number) => Promise<void> | void;
  fallbackFn?: () => Promise<T>;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  attemptsOrOptions: number | RetryOptions<T> = 3,
  baseDelayMsArg = 1500,
): Promise<T> {
  const opts: RetryOptions<T> =
    typeof attemptsOrOptions === 'number'
      ? { attempts: attemptsOrOptions, baseDelayMs: baseDelayMsArg }
      : attemptsOrOptions;

  const attempts = opts.attempts ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 1500;
  const waitOnNetworkLoss = opts.waitOnNetworkLoss !== false;
  let lastError: unknown;
  let i = 0;
  let networkPauses = 0;

  while (i < attempts) {
    try {
      return await fn();
    } catch (error: unknown) {
      lastError = error;

      // If internet connection dropped, pause and wait for connectivity rather than failing
      if (waitOnNetworkLoss && isNetworkError(error) && networkPauses < 20) {
        networkPauses++;
        await waitForConnectivity({
          probeUrl: 'https://generativelanguage.googleapis.com',
          onWaiting: async (attempt, elapsedMs) => {
            if (opts.onNetworkPause) {
              await opts.onNetworkPause(attempt, elapsedMs);
            }
          },
          onResumed: async (elapsedMs) => {
            if (opts.onNetworkResume) {
              await opts.onNetworkResume(elapsedMs);
            }
          },
        });
        continue;
      }

      const msg = extractErrorMessage(error);
      const isNonRetryable =
        msg.includes('API_KEY_INVALID') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('INVALID_ARGUMENT') ||
        isHardQuotaExhausted(error);

      if (isNonRetryable || i === attempts - 1) {
        if (isRateLimitError(error) && opts.fallbackFn) {
          try {
            return await withNetworkAutoResume(opts.fallbackFn!, {
              probeUrl: 'https://generativelanguage.googleapis.com',
              onPause: async (_err, attempt, elapsedMs) => {
                if (opts.onNetworkPause) await opts.onNetworkPause(attempt, elapsedMs);
              },
              onResume: async (elapsedMs) => {
                if (opts.onNetworkResume) await opts.onNetworkResume(elapsedMs);
              },
            });
          } catch (fallbackError: unknown) {
            throw new Error(formatGeminiError(fallbackError));
          }
        }
        throw new Error(formatGeminiError(error));
      }

      let delay = baseDelayMs * Math.pow(2, i);
      if (isRateLimitError(error)) {
        const parsedDelay = parseRetryDelayMs(error, i);
        if (parsedDelay !== null) {
          delay = Math.min(65000, parsedDelay);
        }
      }

      if (opts.onRetryWait) {
        await opts.onRetryWait(
          delay,
          i + 1,
          isRateLimitError(error) ? 'Rate limit reached' : 'Transient error',
        );
      }

      await new Promise((resolve) => setTimeout(resolve, delay));
      i++;
    }
  }

  throw new Error(formatGeminiError(lastError));
}
