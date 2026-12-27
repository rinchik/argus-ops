import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import {
  ackCommand,
  claimCommand,
  completeCommand,
  enqueueCommand,
  payloadDigest,
} from '../src/bridge/commands.js';
import { appendEvent, pollEvents } from '../src/bridge/events.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function freshStore(): Store {
  dir = mkdtempSync(join(tmpdir(), 'argus-delivery-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  return store;
}

describe('command delivery (03.4)', () => {
  it('enqueues once, deduplicates identical retries, and denies changed bodies', () => {
    const s = freshStore();
    const input = {
      id: 'cmd-1',
      runId: 'run-1',
      op: 'submit',
      payloadJson: '{"prompt":"hi"}',
      epoch: 1,
      ttlMs: 60_000,
    };
    expect(enqueueCommand(s, input)).toBe('created');
    expect(enqueueCommand(s, input)).toBe('duplicate');
    expect(enqueueCommand(s, { ...input, payloadJson: '{"prompt":"different"}' })).toBe('conflict');
    expect(s.getBridgeCommand('cmd-1')?.payload_json).toBe('{"prompt":"hi"}');
  });

  it('claims, acks, and completes exactly once by the claimant', () => {
    const s = freshStore();
    enqueueCommand(s, {
      id: 'cmd-2',
      runId: 'run-1',
      op: 'submit',
      payloadJson: '{}',
      epoch: 1,
      ttlMs: 60_000,
    });
    const claimed = claimCommand(s, 'worker-1');
    expect(claimed?.id).toBe('cmd-2');
    expect(claimCommand(s, 'worker-2')).toBeNull();
    expect(ackCommand(s, 'cmd-2', 'worker-2')).toBe(false);
    expect(ackCommand(s, 'cmd-2', 'worker-1')).toBe(true);
    expect(completeCommand(s, 'cmd-2', 'worker-1', payloadDigest('ok'))).toBe(true);
    expect(completeCommand(s, 'cmd-2', 'worker-1', payloadDigest('ok'))).toBe(true);
    expect(completeCommand(s, 'cmd-2', 'worker-1', payloadDigest('changed'))).toBe(false);
    expect(completeCommand(s, 'cmd-2', 'worker-2', payloadDigest('ok'))).toBe(false);
  });

  it('redacts bridge response bodies before persistence (09.1a3)', () => {
    const s = freshStore();
    enqueueCommand(s, {
      id: 'cmd-secret',
      runId: 'run-secret',
      op: 'ssh_probe',
      payloadJson: '{}',
      epoch: 1,
      ttlMs: 60_000,
    });
    expect(claimCommand(s, 'worker-1')?.id).toBe('cmd-secret');
    expect(ackCommand(s, 'cmd-secret', 'worker-1')).toBe(true);
    const raw = JSON.stringify({
      op: 'ssh_probe',
      output: 'api_key=supersecretvalue123 status ok',
    });
    expect(completeCommand(s, 'cmd-secret', 'worker-1', payloadDigest(raw), raw)).toBe(true);
    const stored = s.getBridgeCommandResponse('run-secret') ?? '';
    expect(stored).not.toContain('supersecretvalue123');
    expect(stored).toContain('***redacted***');
  });

  it('expired commands are unavailable, never replayed', () => {
    const s = freshStore();
    enqueueCommand(s, {
      id: 'cmd-3',
      runId: 'run-1',
      op: 'submit',
      payloadJson: '{}',
      epoch: 1,
      ttlMs: -1,
    });
    expect(claimCommand(s, 'worker-1')).toBeNull();
    expect(s.expireBridgeCommands()).toBe(1);
    expect(s.getBridgeCommand('cmd-3')?.status).toBe('expired');
    expect(claimCommand(s, 'worker-1')).toBeNull();
  });
});

describe('event journal (03.4)', () => {
  it('appends idempotently, denies conflicting digests, and polls by cursor', () => {
    const s = freshStore();
    expect(
      appendEvent(s, {
        runId: 'run-1',
        cursor: 1,
        type: 'run.started',
        payloadJson: '{}',
        epoch: 1,
      }),
    ).toBe('appended');
    expect(
      appendEvent(s, {
        runId: 'run-1',
        cursor: 1,
        type: 'run.started',
        payloadJson: '{}',
        epoch: 1,
      }),
    ).toBe('duplicate');
    expect(
      appendEvent(s, {
        runId: 'run-1',
        cursor: 1,
        type: 'run.started',
        payloadJson: '{"x":1}',
        epoch: 1,
      }),
    ).toBe('conflict');
    appendEvent(s, {
      runId: 'run-1',
      cursor: 2,
      type: 'run.delta',
      payloadJson: '"text"',
      epoch: 1,
    });
    const page = pollEvents(s, 'run-1', 0);
    expect(page.events.map((e) => e.cursor)).toEqual([1, 2]);
    expect(page.nextCursor).toBe(2);
    expect(pollEvents(s, 'run-1', 2).events).toEqual([]);
  });

  it('two standalone runs each start at sequence 1 and apply once', () => {
    const s = freshStore();
    expect(
      appendEvent(s, {
        runId: 'run-a',
        cursor: 1,
        type: 'run.started',
        payloadJson: '{}',
        epoch: 1,
      }),
    ).toBe('appended');
    expect(
      appendEvent(s, {
        runId: 'run-b',
        cursor: 1,
        type: 'run.started',
        payloadJson: '{}',
        epoch: 1,
      }),
    ).toBe('appended');
    expect(
      appendEvent(s, {
        runId: 'run-a',
        cursor: 1,
        type: 'run.started',
        payloadJson: '{}',
        epoch: 2,
      }),
    ).toBe('duplicate');
    expect(pollEvents(s, 'run-a', 0).events).toHaveLength(1);
    expect(pollEvents(s, 'run-b', 0).events).toHaveLength(1);
  });
});
