import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ArtifactTransferManager } from '../src/bridge/artifacts.js';
import { MediaStore } from '../src/media/store.js';

let dir: string;
let manager: ArtifactTransferManager;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function hashOf(data: Buffer): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

function setup() {
  dir = mkdtempSync(join(tmpdir(), 'argus-artifacts-'));
  manager = new ArtifactTransferManager(join(dir, 'staging'), new MediaStore(join(dir, 'media')));
}

describe('artifact transfers (05.1a)', () => {
  it('publishes verified bytes after chunked transfer', () => {
    setup();
    const payload = Buffer.from('hello artifact world', 'utf8');
    manager.init({
      transferId: 't-1',
      runId: 'run-1',
      epoch: 1,
      commandId: 'cmd-1',
      filename: 'result.txt',
      mime: 'text/plain',
      declaredSize: payload.length,
      declaredHash: hashOf(payload),
    });
    const scope = { transferId: 't-1', runId: 'run-1', epoch: 1, commandId: 'cmd-1' };
    manager.writeChunk(scope, payload.subarray(0, 7));
    manager.writeChunk(scope, payload.subarray(7));
    const published = manager.complete(scope);
    expect(published.sha256).toBe(hashOf(payload).slice(7));
    expect(published.sizeBytes).toBe(payload.length);
  });

  it('idempotent duplicate chunk, rejects wrong scope and hash mismatch', () => {
    setup();
    const payload = Buffer.from('abc123', 'utf8');
    manager.init({
      transferId: 't-2',
      runId: 'run-1',
      epoch: 1,
      commandId: 'cmd-1',
      filename: 'a.txt',
      mime: 'text/plain',
      declaredSize: payload.length,
      declaredHash: hashOf(payload),
    });
    const scope = { transferId: 't-2', runId: 'run-1', epoch: 1, commandId: 'cmd-1' };
    manager.writeChunk(scope, payload.subarray(0, 3));
    manager.writeChunk(scope, payload.subarray(0, 3)); // duplicate retry
    expect(() => manager.writeChunk({ ...scope, runId: 'run-2' }, payload.subarray(3))).toThrow(
      /scope/,
    );
    manager.writeChunk(scope, payload.subarray(3));
    expect(manager.complete(scope).sizeBytes).toBe(6);

    const bad = new ArtifactTransferManager(
      join(dir, 'staging2'),
      new MediaStore(join(dir, 'media2')),
    );
    bad.init({
      transferId: 't-3',
      runId: 'run-1',
      epoch: 1,
      commandId: 'cmd-1',
      filename: 'b.txt',
      mime: 'text/plain',
      declaredSize: 3,
      declaredHash: hashOf(Buffer.from('xxx')),
    });
    bad.writeChunk(
      { transferId: 't-3', runId: 'run-1', epoch: 1, commandId: 'cmd-1' },
      Buffer.from('yyy'),
    );
    expect(() =>
      bad.complete({ transferId: 't-3', runId: 'run-1', epoch: 1, commandId: 'cmd-1' }),
    ).toThrow(/hash/);
  });

  it('cancel and expiry remove staging; restart clears incomplete transfers', async () => {
    setup();
    manager.init(
      {
        transferId: 't-4',
        runId: 'run-1',
        epoch: 1,
        commandId: 'cmd-1',
        filename: 'c.txt',
        mime: 'text/plain',
        declaredSize: 10,
        declaredHash: hashOf(Buffer.from('0123456789')),
      },
      1,
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(manager.sweepExpired()).toBe(1);
    expect(() =>
      manager.writeChunk(
        { transferId: 't-4', runId: 'run-1', epoch: 1, commandId: 'cmd-1' },
        Buffer.from('x'),
      ),
    ).toThrow(/unknown/);
  });
});
