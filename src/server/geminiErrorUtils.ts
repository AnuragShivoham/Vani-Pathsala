export function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function isRateLimitError(error: unknown): boolean {
  const msg = extractErrorMessage(error);
  const lower = msg.toLowerCase();
  const status = (error as { status?: number; code?: number } | null)?.status ??
    (error as { status?: number; code?: number } | null)?.code;
  return (
    status === 429 ||
    /\b429\b/.test(msg) ||
    lower.includes('resource_exhausted') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  );
}

export function parseRetryDelayMs(error: unknown, attempt = 0): number | null {
  const msg = extractErrorMessage(error);

  // Match Gemini RetryInfo JSON e.g. "retryDelay":"34s" or "retryDelay": "34.5s"
  const jsonMatch = msg.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (jsonMatch) {
    const secs = parseFloat(jsonMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.ceil(secs * 1000) + 1000;
    }
  }

  // Match prose e.g. "Please retry in 34.5s" or "retry after 12 seconds"
  const proseMatch = msg.match(/retry\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*(?:s|sec|seconds)/i);
  if (proseMatch) {
    const secs = parseFloat(proseMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.ceil(secs * 1000) + 1000;
    }
  }

  if (isRateLimitError(error)) {
    const fallbacks = [5000, 12000, 25000];
    return fallbacks[Math.min(attempt, fallbacks.length - 1)];
  }

  return null;
}

export function isHardQuotaExhausted(error: unknown): boolean {
  const msg = extractErrorMessage(error).toLowerCase();
  const delay = parseRetryDelayMs(error, 0);
  // If server explicitly tells us to wait > 70 seconds, or reports 0-quota / daily limit
  if (delay !== null && delay > 70000) return true;
  if (
    msg.includes('perday') ||
    msg.includes('requestsperday') ||
    msg.includes('limit: 0') ||
    msg.includes('quota_limit_value":"0"')
  ) {
    return true;
  }
  return false;
}

export function formatGeminiError(error: unknown): string {
  const msg = extractErrorMessage(error);
  const lower = msg.toLowerCase();

  if (
    msg.startsWith('Gemini API ') ||
    msg.startsWith('Invalid Gemini API key') ||
    msg.startsWith('Permission denied by Gemini API')
  ) {
    return msg;
  }

  if (isRateLimitError(error)) {
    if (isHardQuotaExhausted(error)) {
      return (
        'Gemini API quota limit reached (429 RESOURCE_EXHAUSTED). Any completed questions, PNGs, and audio clips have been saved. ' +
        'Select a billing-enabled API key in Settings > Secrets for higher quota, or wait for your quota to reset and click Retry.'
      );
    }
    return (
      'Gemini API rate limit reached (429). Any completed questions, PNGs, and audio clips have been saved. ' +
      'Wait ~30–60 seconds and click Retry to resume from the last checkpoint, or use a billing-enabled key in Settings > Secrets.'
    );
  }

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    return 'Invalid Gemini API key. Please check GEMINI_API_KEY in Settings > Secrets.';
  }

  if (lower.includes('permission_denied') || /\b403\b/.test(msg)) {
    return 'Permission denied by Gemini API (403). Please verify your API key permissions in Settings > Secrets.';
  }

  return msg;
}
