import type { PiUsage } from './protocol.js';

/**
 * Native event projection and analytics (task 07.2).
 * Events are deduplicated by stable (workerId, runId,
 * sequence) independent of connection epoch, so reconnect
 * replays never double-count. Usage is counted once per
 * message id: cumulative snapshots from the same message
 * replace, never add. Full-session totals are never summed
 * into Argus per-turn statistics.
 */
export interface NativeEvent {
  readonly workerId: string;
  readonly runId: string;
  readonly sequence: number;
  readonly epoch: number;
  readonly type: string;
  readonly messageId?: string;
  readonly usage?: PiUsage;
}

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export class NativeAnalytics {
  private seen = new Set<string>();
  private usageByMessage = new Map<string, PiUsage>();
  private readonly events: NativeEvent[] = [];

  apply(event: NativeEvent): boolean {
    const key = `${event.workerId}:${event.runId}:${event.sequence}`;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    this.events.push(event);
    if (event.messageId && event.usage) {
      this.usageByMessage.set(event.messageId, event.usage);
    }
    return true;
  }

  totals(): UsageTotals {
    const totals: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const usage of this.usageByMessage.values()) {
      totals.input += usage.input ?? 0;
      totals.output += usage.output ?? 0;
      totals.cacheRead += usage.cacheRead ?? 0;
      totals.cacheWrite += usage.cacheWrite ?? 0;
    }
    return totals;
  }

  count(): number {
    return this.events.length;
  }
}
