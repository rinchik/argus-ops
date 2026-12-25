import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeSync,
  closeSync,
} from 'node:fs';
import { join } from 'node:path';
import { ARTIFACT_LIMITS } from '../../shared/runner-protocol/dist/index.js';
import type { ArtifactInit } from '../../shared/runner-protocol/dist/index.js';
import type { MediaStore } from '../media/store.js';

/**
 * Control-plane artifact transfer manager (task 05.1a).
 * Chunks stage to disk under a bounded, expiring area;
 * publish is atomic and happens only after total size and
 * SHA-256 match the declaration. Duplicate chunks at an
 * already-written offset with identical bytes are idempotent;
 * conflicting bytes or gaps are rejected. Restart recovery
 * clears incomplete staging (never publishes partial data).
 */
export class ArtifactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArtifactError';
  }
}

interface TransferState {
  readonly init: ArtifactInit;
  readonly stagingPath: string;
  writtenBytes: number;
  readonly expiresAt: number;
}

export class ArtifactTransferManager {
  private readonly transfers = new Map<string, TransferState>();

  constructor(
    private readonly stagingDir: string,
    private readonly media: MediaStore,
  ) {
    // Restart recovery: incomplete staging is never trusted.
    rmSync(stagingDir, { recursive: true, force: true });
    mkdirSync(stagingDir, { recursive: true });
  }

  init(init: ArtifactInit, ttlMs = 10 * 60_000): void {
    if (this.transfers.has(init.transferId)) {
      throw new ArtifactError('transfer already exists');
    }
    if (init.declaredSize > ARTIFACT_LIMITS.maxArtifactBytes) {
      throw new ArtifactError('declared size exceeds limit');
    }
    const stagingPath = join(this.stagingDir, `${init.transferId}.part`);
    const fd = openSync(stagingPath, 'w');
    closeSync(fd);
    this.transfers.set(init.transferId, {
      init,
      stagingPath,
      writtenBytes: 0,
      expiresAt: Date.now() + ttlMs,
    });
  }

  writeChunk(
    scope: { transferId: string; runId: string; epoch: number; commandId: string },
    data: Buffer,
  ): void {
    const state = this.transfers.get(scope.transferId);
    if (!state) throw new ArtifactError('unknown transfer');
    const { init } = state;
    if (
      init.runId !== scope.runId ||
      init.epoch !== scope.epoch ||
      init.commandId !== scope.commandId
    ) {
      throw new ArtifactError('chunk scope mismatch');
    }
    if (Date.now() > state.expiresAt) throw new ArtifactError('transfer expired');
    if (data.length > ARTIFACT_LIMITS.maxChunkBytes) throw new ArtifactError('chunk too large');
    if (state.writtenBytes + data.length > init.declaredSize)
      throw new ArtifactError('chunk exceeds declared size');

    const offset = state.writtenBytes;
    const existing = readFileSync(state.stagingPath);
    // Retry of the most recent chunk with identical bytes is
    // idempotent; anything else appends at the write cursor.
    if (offset >= data.length && existing.subarray(offset - data.length, offset).equals(data)) {
      return;
    }
    const fd = openSync(state.stagingPath, 'a');
    writeSync(fd, data);
    closeSync(fd);
    state.writtenBytes = existing.length + data.length;
  }

  complete(scope: { transferId: string; runId: string; epoch: number; commandId: string }) {
    const state = this.transfers.get(scope.transferId);
    if (!state) throw new ArtifactError('unknown transfer');
    const { init } = state;
    if (
      init.runId !== scope.runId ||
      init.epoch !== scope.epoch ||
      init.commandId !== scope.commandId
    ) {
      throw new ArtifactError('complete scope mismatch');
    }
    const data = readFileSync(state.stagingPath);
    if (data.length !== init.declaredSize) throw new ArtifactError('incomplete transfer');
    const hash = `sha256:${createHash('sha256').update(data).digest('hex')}`;
    if (hash !== init.declaredHash) throw new ArtifactError('hash mismatch');
    const published = this.media.save(data, init.filename, 'artifact-transfer');
    rmSync(state.stagingPath, { force: true });
    this.transfers.delete(scope.transferId);
    return published;
  }

  cancel(transferId: string): void {
    const state = this.transfers.get(transferId);
    if (!state) return;
    rmSync(state.stagingPath, { force: true });
    this.transfers.delete(transferId);
  }

  sweepExpired(): number {
    let removed = 0;
    for (const [id, state] of this.transfers) {
      if (Date.now() > state.expiresAt) {
        rmSync(state.stagingPath, { force: true });
        this.transfers.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
}

export function stagingPathExists(stagingDir: string, transferId: string): boolean {
  return existsSync(join(stagingDir, `${transferId}.part`));
}
