import type { Store, BridgeEventRow } from '../db/store.js';
import { payloadDigest } from './commands.js';

/**
 * Event journal (task 03.4). Append is idempotent on
 * (run_id, cursor) with an identical digest — safe to retry
 * across reconnect epochs — and denied when the digest
 * differs. Polling is cursor-bounded and ordered.
 */
export type AppendEventResult = 'appended' | 'duplicate' | 'conflict';

/** Bounded transient (in-memory only) events for live thinking.
 *  Thinking deltas render in the browser but are never written
 *  to the durable journal (P.4f); a restart loses them and the
 *  client reconnects from native history instead. */
const TRANSIENT_MAX_PER_RUN = 500;
const TRANSIENT_TTL_MS = 10 * 60 * 1000;
const transientEvents = new Map<string, { events: BridgeEventRow[]; expiresAt: number }>();

function appendTransientEvent(input: {
  runId: string;
  cursor: number;
  type: string;
  payloadJson: string;
}): void {
  const now = Date.now();
  const entry = transientEvents.get(input.runId);
  if (!entry || entry.expiresAt <= now) {
    transientEvents.set(input.runId, {
      events: [
        {
          run_id: input.runId,
          cursor: input.cursor,
          type: input.type,
          payload_json: input.payloadJson,
          epoch: 0,
          digest: '',
        } as unknown as BridgeEventRow,
      ],
      expiresAt: now + TRANSIENT_TTL_MS,
    });
    return;
  }
  if (!entry.events.some((e) => e.cursor === input.cursor)) {
    entry.events.push({
      run_id: input.runId,
      cursor: input.cursor,
      type: input.type,
      payload_json: input.payloadJson,
      epoch: 0,
      digest: '',
    } as unknown as BridgeEventRow);
    if (entry.events.length > TRANSIENT_MAX_PER_RUN) entry.events.shift();
  }
}

export function pollTransientEvents(runId: string, afterCursor: number): BridgeEventRow[] {
  const entry = transientEvents.get(runId);
  if (!entry || entry.expiresAt <= Date.now()) {
    transientEvents.delete(runId);
    return [];
  }
  return entry.events.filter((e) => e.cursor > afterCursor).sort((a, b) => a.cursor - b.cursor);
}

export function appendEvent(
  store: Store,
  input: {
    runId: string;
    cursor: number;
    type: string;
    payloadJson: string;
    epoch: number;
    transient?: boolean;
  },
): AppendEventResult {
  if (input.transient) {
    appendTransientEvent(input);
    return 'appended';
  }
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
