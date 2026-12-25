import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkerArtifactStager } from '../src/artifact-transfer.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('WorkerArtifactStager (05.1a)', () => {
  it('stages, deduplicates retries, and publishes atomically on hash match', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-artifacts-'));
    const stager = new WorkerArtifactStager(join(dir, 'artifacts'));
    const payload = Buffer.from('worker artifact bytes', 'utf8');
    const hash = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
    stager.init({
      transferId: 'w-1',
      runId: 'run-1',
      epoch: 1,
      commandId: 'cmd-1',
      declaredSize: payload.length,
      declaredHash: hash,
    });
    const scope = { transferId: 'w-1', runId: 'run-1', epoch: 1, commandId: 'cmd-1' };
    stager.writeChunk(scope, payload.subarray(0, 5));
    stager.writeChunk(scope, payload.subarray(0, 5)); // idempotent retry
    stager.writeChunk(scope, payload.subarray(5));
    expect(stager.complete(scope)).toBe(join(dir, 'artifacts', 'w-1.bin'));
  });

  it('rejects scope mismatch and hash mismatch', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-artifacts-'));
    const stager = new WorkerArtifactStager(join(dir, 'artifacts'));
    stager.init({
      transferId: 'w-2',
      runId: 'run-1',
      epoch: 1,
      commandId: 'cmd-1',
      declaredSize: 3,
      declaredHash: `sha256:${'0'.repeat(64)}`,
    });
    expect(() =>
      stager.writeChunk(
        { transferId: 'w-2', runId: 'run-2', epoch: 1, commandId: 'cmd-1' },
        Buffer.from('abc'),
      ),
    ).toThrow(/scope/);
    stager.writeChunk(
      { transferId: 'w-2', runId: 'run-1', epoch: 1, commandId: 'cmd-1' },
      Buffer.from('abc'),
    );
    expect(() =>
      stager.complete({ transferId: 'w-2', runId: 'run-1', epoch: 1, commandId: 'cmd-1' }),
    ).toThrow(/hash/);
  });
});
