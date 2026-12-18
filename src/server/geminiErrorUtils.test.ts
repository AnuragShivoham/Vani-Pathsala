import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatGeminiError,
  isHardQuotaExhausted,
  isRateLimitError,
  parseRetryDelayMs,
} from './geminiErrorUtils.ts';

test('isRateLimitError detects 429 and RESOURCE_EXHAUSTED messages', () => {
  assert.equal(
    isRateLimitError(new Error('429 You exceeded your current quota, please check your plan and billing details.')),
    true,
  );
  assert.equal(isRateLimitError({ status: 429, message: 'Too Many Requests' }), true);
  assert.equal(isRateLimitError(new Error('RESOURCE_EXHAUSTED: quota exceeded')), true);
  assert.equal(isRateLimitError(new Error('Network timeout')), false);
});

test('parseRetryDelayMs extracts retryDelay from JSON and prose', () => {
  const err1 = new Error('{"error":{"code":429,"details":[{"retryDelay":"34s"}]}}');
  assert.equal(parseRetryDelayMs(err1), 35000);

  const err2 = new Error('Quota exceeded. Please retry in 12.5s.');
  assert.equal(parseRetryDelayMs(err2), 13500);
});

test('isHardQuotaExhausted identifies daily or zero-limit errors', () => {
  assert.equal(
    isHardQuotaExhausted(new Error('429 GenerateRequestsPerDayPerProjectPerModel quota exceeded')),
    true,
  );
  assert.equal(
    isHardQuotaExhausted(new Error('429 You exceeded your current quota. Please retry in 15s.')),
    false,
  );
});

test('formatGeminiError produces actionable message on 429 without raw dumps', () => {
  const formatted = formatGeminiError(
    new Error('429 You exceeded your current quota, please check your plan and billing details.'),
  );
  assert.ok(formatted.includes('429'));
  assert.ok(formatted.includes('Settings > Secrets'));
  assert.ok(formatted.includes('Retry'));
});
