import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isNetworkError,
  waitForConnectivity,
  withNetworkAutoResume,
} from './networkResilience.ts';

test('isNetworkError detects fetch, socket, DNS, and gateway outages without matching 429 or auth errors', () => {
  assert.equal(isNetworkError(new TypeError('fetch failed')), true);
  assert.equal(isNetworkError(Object.assign(new Error('connect'), { code: 'ENOTFOUND' })), true);
  assert.equal(
    isNetworkError(new Error('request failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) })),
    true,
  );
  assert.equal(isNetworkError(Object.assign(new Error('Bad Gateway'), { status: 502 })), true);
  assert.equal(isNetworkError(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), true);

  assert.equal(isNetworkError(Object.assign(new Error('Too Many Requests'), { status: 429 })), false);
  assert.equal(isNetworkError(new Error('API_KEY_INVALID')), false);
});

test('waitForConnectivity pauses until probe succeeds and fires onWaiting + onResumed callbacks', async () => {
  let probeCalls = 0;
  let waitingCount = 0;
  let resumedCalled = false;

  const result = await waitForConnectivity({
    checkIntervalMs: 10,
    maxIntervalMs: 20,
    sleepFn: async () => {},
    probeFn: async () => {
      probeCalls++;
      return probeCalls >= 3;
    },
    onWaiting: () => {
      waitingCount++;
    },
    onResumed: () => {
      resumedCalled = true;
    },
  });

  assert.equal(result.attempts, 3);
  assert.equal(waitingCount, 3);
  assert.equal(resumedCalled, true);
});

test('withNetworkAutoResume pauses on connection loss and resumes automatically once reconnected', async () => {
  let runAttempts = 0;
  let probeAttempts = 0;
  const events: string[] = [];

  const value = await withNetworkAutoResume(
    async () => {
      runAttempts++;
      if (runAttempts === 1) {
        throw new TypeError('fetch failed');
      }
      return 'ok-after-reconnect';
    },
    {
      checkIntervalMs: 5,
      sleepFn: async () => {},
      probeFn: async () => {
        probeAttempts++;
        return probeAttempts >= 2;
      },
      onPause: (_err, attempt) => {
        events.push(`paused:${attempt}`);
      },
      onResume: () => {
        events.push('resumed');
      },
    },
  );

  assert.equal(value, 'ok-after-reconnect');
  assert.equal(runAttempts, 2);
  assert.deepEqual(events, ['paused:1', 'paused:2', 'resumed']);
});

test('withNetworkAutoResume rethrows non-network errors immediately without pausing', async () => {
  let paused = false;
  await assert.rejects(
    () =>
      withNetworkAutoResume(
        async () => {
          throw new Error('INVALID_ARGUMENT');
        },
        {
          onPause: () => {
            paused = true;
          },
        },
      ),
    /INVALID_ARGUMENT/,
  );
  assert.equal(paused, false);
});
