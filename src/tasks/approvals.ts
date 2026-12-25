import { createHash } from 'node:crypto';
import type { ApprovalRow, Store } from '../db/store.js';

/**
 * Approval grants (task 04.5). Decisions bind to the exact
 * canonical action digest, epoch, and run scope, expire, and
 * are consumed at most once. Historical (pre-grant) approvals
 * remain readable but are never consumable.
 */
export function canonicalActionDigest(action: string, details?: string | null): string {
  return createHash('sha256')
    .update(JSON.stringify({ action, details: details ?? null }), 'utf8')
    .digest('hex');
}

export function requestApproval(
  store: Store,
  input: {
    taskId: string | null;
    action: string;
    details?: string | null;
    epoch: number;
    runId: string;
    ttlMs: number;
  },
): ApprovalRow {
  return store.createApprovalWithGrant({
    taskId: input.taskId,
    action: input.action,
    details: input.details,
    actionDigest: canonicalActionDigest(input.action, input.details),
    epoch: input.epoch,
    runId: input.runId,
    expiresAt: new Date(Date.now() + input.ttlMs).toISOString(),
  });
}

export function decideApproval(
  store: Store,
  approvalId: string,
  decision: 'approved' | 'denied',
  decidedBy: string,
): boolean {
  return store.decideApproval(approvalId, decision, decidedBy);
}

export function consumeGrant(
  store: Store,
  approvalId: string,
  grant: { digest: string; epoch: number; runId: string },
): boolean {
  return store.consumeApproval(approvalId, grant);
}
