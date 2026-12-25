import type { Store, BridgeEventRow } from '../db/store.js';
import { payloadDigest } from './commands.js';

/**
 * Event journal (task 03.4). Append is idempotent on
 * (run_id, cursor) with an identical digest — safe to retry
 * across reconnect epochs — and denied when the digest
 * differs. Polling is cursor-bounded and ordered.
 */
export type AppendEventResult = 'appended' | 'duplicate' | 'conflict';

export function appendEvent(
  store: Store,
  input: { runId: string; cursor: number; type: string; payloadJson: string; epoch: number },
): AppendEventResult {
  const digest = payloadDigest(input.payloadJson);
  const existing = store.getBridgeEvent(input.runId, input.cursor);
  if (existing) {
    return existing.digest === digest ? 'duplicate' : 'conflict';
  }
  store.insertBridgeEvent({ ...input, digest });
  return 'appended';
}

export function pollEvents(
  store: Store,
  runId: string,
  afterCursor: number,
  limit = 200,
): { events: BridgeEventRow[]; nextCursor: number } {
  const events = store.pollBridgeEvents(runId, afterCursor, limit);
  const last = events[events.length - 1];
  return { events, nextCursor: last ? last.cursor : afterCursor };
}
