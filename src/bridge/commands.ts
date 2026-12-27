import { createHash } from 'node:crypto';
import type { Store } from '../db/store.js';
import { redactText, redactValue } from '../logging/redact.js';

/**
 * Command delivery (task 03.4). Enqueue is deduplicated by
 * command id + payload digest: the same id with a different
 * body is a conflict, never a silent overwrite. Commands
 * expire instead of being replayed; completion is recorded
 * exactly once by the claiming worker.
 */
export function payloadDigest(payloadJson: string): string {
  return createHash('sha256').update(payloadJson, 'utf8').digest('hex');
}

export type EnqueueResult = 'created' | 'duplicate' | 'conflict';

export function enqueueCommand(
  store: Store,
  input: {
    id: string;
    runId: string;
    op: string;
    payloadJson: string;
    epoch: number;
    ttlMs: number;
  },
): EnqueueResult {
  const digest = payloadDigest(input.payloadJson);
  const existing = store.getBridgeCommand(input.id);
  if (existing) {
    return existing.payload_digest === digest ? 'duplicate' : 'conflict';
  }
  store.insertBridgeCommand({
    id: input.id,
    runId: input.runId,
    op: input.op,
    payloadDigest: digest,
    payloadJson: input.payloadJson,
    epoch: input.epoch,
    expiresAt: new Date(Date.now() + input.ttlMs).toISOString(),
  });
  return 'created';
}

export function claimCommand(store: Store, workerId: string) {
  return store.claimNextBridgeCommand(workerId);
}

export function ackCommand(store: Store, commandId: string, workerId: string): boolean {
  return store.ackBridgeCommand(commandId, workerId);
}

export function completeCommand(
  store: Store,
  commandId: string,
  workerId: string,
  responseDigest: string,
  responseBody?: string,
): boolean {
  const existing = store.getBridgeCommand(commandId);
  if (!existing) return false;
  if (existing.status === 'done') {
    // Idempotent only for the identical response from the claimant.
    return existing.response_digest === responseDigest && existing.claimed_by === workerId;
  }
  // Redact before persistence (09.1a3): bridge responses carry
  // SSH/tool output that must never be stored raw. The digest
  // remains over the original body for idempotency checks.
  let storedBody = responseBody;
  if (storedBody !== undefined) {
    try {
      storedBody = JSON.stringify(redactValue(JSON.parse(storedBody) as unknown));
    } catch {
      storedBody = redactText(storedBody);
    }
  }
  return store.completeBridgeCommand(commandId, workerId, responseDigest, storedBody);
}

export function expireCommands(store: Store): number {
  return store.expireBridgeCommands();
}
