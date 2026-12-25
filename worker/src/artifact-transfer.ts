import { createHash } from 'node:crypto';
import {
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
  closeSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * Worker-side artifact staging (task 05.1a). Mirrors the
 * control-plane transfer rules: scoped by transfer/run/
 * epoch/command, bounded chunks, idempotent last-chunk
 * retries, hash verification, and atomic publish. Staging
 * lives only in the worker's own directory.
 */
export class WorkerArtifactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkerArtifactError';
  }
}

interface Staging {
  readonly runId: string;
  readonly epoch: number;
  readonly commandId: string;
  readonly declaredSize: number;
  readonly declaredHash: string;
  readonly path: string;
  written: number;
}

export class WorkerArtifactStager {
  private readonly staged = new Map<string, Staging>();

  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  init(input: {
    transferId: string;
    runId: string;
    epoch: number;
    commandId: string;
    declaredSize: number;
    declaredHash: string;
  }): void {
    if (this.staged.has(input.transferId)) throw new WorkerArtifactError('transfer exists');
    const path = join(this.dir, `${input.transferId}.part`);
    const fd = openSync(path, 'w');
    closeSync(fd);
    this.staged.set(input.transferId, { ...input, path, written: 0 });
  }

  writeChunk(
    scope: { transferId: string; runId: string; epoch: number; commandId: string },
    data: Buffer,
  ): void {
    const state = this.staged.get(scope.transferId);
    if (!state) throw new WorkerArtifactError('unknown transfer');
    if (
      state.runId !== scope.runId ||
      state.epoch !== scope.epoch ||
      state.commandId !== scope.commandId
    ) {
      throw new WorkerArtifactError('scope mismatch');
    }
    if (state.written >= data.length) {
      const existing = readFileSync(state.path);
      if (existing.subarray(state.written - data.length, state.written).equals(data)) return;
    }
    if (state.written + data.length > state.declaredSize) {
      throw new WorkerArtifactError('exceeds declared size');
    }
    const fd = openSync(state.path, 'a');
    writeSync(fd, data);
    closeSync(fd);
    state.written += data.length;
  }

  complete(scope: { transferId: string; runId: string; epoch: number; commandId: string }): string {
    const state = this.staged.get(scope.transferId);
    if (!state) throw new WorkerArtifactError('unknown transfer');
    if (
      state.runId !== scope.runId ||
      state.epoch !== scope.epoch ||
      state.commandId !== scope.commandId
    ) {
      throw new WorkerArtifactError('scope mismatch');
    }
    const data = readFileSync(state.path);
    if (data.length !== state.declaredSize) throw new WorkerArtifactError('incomplete');
    if (`sha256:${createHash('sha256').update(data).digest('hex')}` !== state.declaredHash) {
      throw new WorkerArtifactError('hash mismatch');
    }
    const published = join(this.dir, `${scope.transferId}.bin`);
    renameSync(state.path, published);
    this.staged.delete(scope.transferId);
    return published;
  }

  cancel(transferId: string): void {
    const state = this.staged.get(transferId);
    if (state) {
      rmSync(state.path, { force: true });
      this.staged.delete(transferId);
    }
  }
}
