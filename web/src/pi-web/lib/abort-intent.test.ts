import { describe, expect, it } from 'vitest';
import {
  abortIntentMatches,
  consumeAbortIntent,
  recordAbortIntent,
  type AbortIntent,
} from './abort-intent.js';

describe('abort intent binding', () => {
  it('matches the originating run before the session id is bound', () => {
    const intent: AbortIntent = { promptRunId: 7, sessionId: null };
    expect(abortIntentMatches(intent, 7, 'session-1')).toBe(true);
    expect(abortIntentMatches(intent, 8, 'session-1')).toBe(false);
  });
  it('does not match a different session after binding', () => {
    const intent: AbortIntent = { promptRunId: 7, sessionId: 'session-1' };
    expect(abortIntentMatches(intent, 7, 'session-2')).toBe(false);
    expect(abortIntentMatches(intent, 7, 'session-1')).toBe(true);
  });
  it('Stop twice keeps the first intent', () => {
    const first = recordAbortIntent(null, 3, null);
    const second = recordAbortIntent(first, 3, 'session-1');
    expect(second).toBe(first);
  });
  it('a newer send supersedes a stale intent', () => {
    const stale: AbortIntent = { promptRunId: 3, sessionId: 'session-1' };
    expect(recordAbortIntent(stale, 4, 'session-1')).toEqual({
      promptRunId: 4,
      sessionId: 'session-1',
    });
  });
  it('rejected send clears the intent so the next send is untouched', () => {
    // Consumption is by exact run; the next send has a new
    // run id, so a leftover intent cannot match it.
    const intent: AbortIntent = { promptRunId: 1, sessionId: null };
    expect(consumeAbortIntent(intent, 2, 'session-1')).toBe(false);
    expect(consumeAbortIntent(intent, 1, 'session-1')).toBe(true);
    expect(consumeAbortIntent(null, 1, 'session-1')).toBe(false);
  });
});
