export type OutboxItemLike = {
  id: string;
  retries: number;
};

/**
 * HTTP status codes 4xx (excluding 408 Request Timeout and 429 Too Many Requests)
 * represent deterministic client/auth/validation rejections and should not be retried.
 */
export function isRetryableOfflineError(error: unknown): boolean {
  const status = Number((error as { status?: unknown } | null)?.status ?? 0);
  if (!Number.isFinite(status) || status === 0) {
    return true;
  }
  if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return false;
  }
  return true;
}

/**
 * Merges any mutations appended during an asynchronous flush with failed/retryable
 * items from the snapshot so concurrent enqueues are never overwritten or lost.
 */
export function mergeFlushedQueue<T extends OutboxItemLike>(
  currentQueue: T[],
  flushedSnapshotIds: ReadonlySet<string>,
  remainingFromSnapshot: T[],
): T[] {
  const appendedDuringFlush = currentQueue.filter((entry) => !flushedSnapshotIds.has(entry.id));
  return [...remainingFromSnapshot, ...appendedDuringFlush];
}
