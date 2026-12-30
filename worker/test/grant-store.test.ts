import { describe, expect, it } from 'vitest';
import { GrantStore } from '../src/grant-store.js';
import { toolCallDigest } from '../src/pi-extension/gate.js';

describe('GrantStore (04.9e4)', () => {
  it('allows the exact tool+args once, scoped to its run', () => {
    const store = new GrantStore();
    store.add({
      runId: 'run-1',
      tool: 'bash',
      args: { command: 'touch marker' },
      epoch: 1,
      expiresAt: Date.now() + 60_000,
    });
    const digest = toolCallDigest({ name: 'bash', args: { command: 'touch marker' } });
    expect(store.consume(digest, 'run-2')).toBe(false);
    expect(store.consume(digest, 'run-1')).toBe(true);
    expect(store.consume(digest, 'run-1')).toBe(false);
  });

  it('denies altered args and expired grants', () => {
    const store = new GrantStore();
    store.add({
      runId: 'run-1',
      tool: 'bash',
      args: { command: 'touch marker' },
      epoch: 1,
      expiresAt: Date.now() - 1,
    });
    expect(
      store.consume(toolCallDigest({ name: 'bash', args: { command: 'rm -rf /' } }), 'run-1'),
    ).toBe(false);
    expect(
      store.consume(toolCallDigest({ name: 'bash', args: { command: 'touch marker' } }), 'run-1'),
    ).toBe(false);
  });
});

describe('GrantStore epoch checks (04.9e7b)', () => {
  it('rejects stale-epoch grants and consumes them', () => {
    const store = new GrantStore();
    store.add({
      runId: 'run-1',
      tool: 'bash',
      args: { command: 'touch marker' },
      epoch: 1,
      expiresAt: Date.now() + 60_000,
    });
    const digest = toolCallDigest({ name: 'bash', args: { command: 'touch marker' } });
    expect(store.consume(digest, 'run-1', 2)).toBe(false);
    expect(store.consume(digest, 'run-1', 1)).toBe(false);
  });
});

describe('GrantStore denials (R.17)', () => {
  it('records a denial once, scoped to exact run/digest/epoch', () => {
    const store = new GrantStore();
    store.recordDenial({
      runId: 'run-1',
      tool: 'bash',
      args: { command: 'touch marker' },
      epoch: 1,
      expiresAt: Date.now() + 60_000,
    });
    const digest = toolCallDigest({ name: 'bash', args: { command: 'touch marker' } });
    expect(store.isDenied(digest, 'run-2', 1)).toBe(false);
    expect(store.isDenied(digest, 'run-1', 2)).toBe(false);
    expect(store.isDenied(digest, 'run-1', 1)).toBe(true);
    expect(store.isDenied(digest, 'run-1', 1)).toBe(false);
  });
});
