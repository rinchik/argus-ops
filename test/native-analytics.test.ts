import { describe, expect, it } from 'vitest';
import { NativeAnalytics } from '../src/pi/analytics.js';

describe('NativeAnalytics (07.2)', () => {
  it('deduplicates by worker/run/sequence regardless of epoch', () => {
    const analytics = new NativeAnalytics();
    const event = {
      workerId: 'w-1',
      runId: 'r-1',
      sequence: 1,
      epoch: 1,
      type: 'delta',
      messageId: 'm-1',
      usage: { input: 10, output: 5 },
    };
    expect(analytics.apply(event)).toBe(true);
    expect(analytics.apply({ ...event, epoch: 2 })).toBe(false);
    expect(analytics.count()).toBe(1);
  });

  it('counts cumulative usage once per message id, replacing snapshots', () => {
    const analytics = new NativeAnalytics();
    analytics.apply({
      workerId: 'w',
      runId: 'r',
      sequence: 1,
      epoch: 1,
      type: 'delta',
      messageId: 'm-1',
      usage: { input: 10, output: 5 },
    });
    analytics.apply({
      workerId: 'w',
      runId: 'r',
      sequence: 2,
      epoch: 1,
      type: 'delta',
      messageId: 'm-1',
      usage: { input: 20, output: 9 },
    });
    analytics.apply({
      workerId: 'w',
      runId: 'r',
      sequence: 3,
      epoch: 1,
      type: 'delta',
      messageId: 'm-2',
      usage: { input: 3, output: 2 },
    });
    expect(analytics.totals()).toEqual({ input: 23, output: 11, cacheRead: 0, cacheWrite: 0 });
  });
});
