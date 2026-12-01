import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { isRetryableOfflineError, mergeFlushedQueue } from './offlineQueueUtils.ts';

describe('offlineQueueUtils Unit Tests', () => {
  it('marks 4xx client/validation errors non-retryable while retrying transient/network errors', () => {
    assert.equal(isRetryableOfflineError({ status: 400 }), false);
    assert.equal(isRetryableOfflineError({ status: 401 }), false);
    assert.equal(isRetryableOfflineError({ status: 403 }), false);
    assert.equal(isRetryableOfflineError({ status: 404 }), false);
    assert.equal(isRetryableOfflineError({ status: 409 }), false);
    assert.equal(isRetryableOfflineError({ status: 422 }), false);

    assert.equal(isRetryableOfflineError({ status: 0 }), true);
    assert.equal(isRetryableOfflineError({ status: 408 }), true);
    assert.equal(isRetryableOfflineError({ status: 429 }), true);
    assert.equal(isRetryableOfflineError({ status: 500 }), true);
    assert.equal(isRetryableOfflineError({ status: 503 }), true);
    assert.equal(isRetryableOfflineError(new Error('Network down')), true);
  });

  it('preserves concurrent mutations enqueued while flush is in flight', () => {
    const snapshotIds = new Set(['m1', 'm2']);
    const remainingFromSnapshot = [{ id: 'm2', retries: 1 }];
    const currentQueueDuringWrite = [
      { id: 'm1', retries: 0 },
      { id: 'm2', retries: 0 },
      { id: 'm3', retries: 0 },
    ];

    const merged = mergeFlushedQueue(currentQueueDuringWrite, snapshotIds, remainingFromSnapshot);
    assert.deepEqual(
      merged.map((m) => m.id),
      ['m2', 'm3'],
    );
  });
});
