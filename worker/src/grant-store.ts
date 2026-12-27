import { toolCallDigest, type GrantCheck } from './pi-extension/gate.js';

/**
 * One-use tool grants (task 04.9e4). A grant binds a run,
 * exact tool+args digest, epoch, and expiry. Consuming
 * removes it; expired or epoch-mismatched grants never
 * allow execution.
 */
interface GrantRecord {
  readonly digest: string;
  readonly epoch: number;
  readonly expiresAt: number;
}

export class GrantStore implements GrantCheck {
  private readonly grants = new Map<string, GrantRecord>();

  add(input: {
    runId: string;
    tool: string;
    args: unknown;
    epoch: number;
    expiresAt: number;
  }): void {
    const digest = toolCallDigest({ name: input.tool, args: input.args });
    this.grants.set(`${input.runId}:${digest}`, {
      digest,
      epoch: input.epoch,
      expiresAt: input.expiresAt,
    });
  }

  consume(digest: string, runId?: string, epoch?: number): boolean {
    const key = runId ? `${runId}:${digest}` : digest;
    const record = this.grants.get(key);
    if (!record) return false;
    // A stale-epoch grant is consumed (never reusable) and denied.
    this.grants.delete(key);
    if (epoch !== undefined && record.epoch !== epoch) return false;
    return Date.now() <= record.expiresAt;
  }
}
