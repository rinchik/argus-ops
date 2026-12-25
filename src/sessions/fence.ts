import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Cooperative cross-context fence (task 04.8a, P4). Uses
 * atomic directory creation (mkdir is exclusive on POSIX and
 * on Docker Desktop synchronized shares) plus immutable
 * metadata. No time/PID/mtime-based stale breaking: a lock
 * directory without valid metadata, or a nonce mismatch, is
 * uncertain and fails closed.
 */
export interface FenceRecord {
  readonly owner: 'browser' | 'cli';
  readonly nonce: string;
  readonly generation: number;
  readonly acquiredAt: string;
}

export class FileFence {
  constructor(private readonly fenceDir: string) {}

  private get lockDir(): string {
    return join(this.fenceDir, 'lock');
  }

  private get metadataPath(): string {
    return join(this.lockDir, 'owner.json');
  }

  current(): FenceRecord | null {
    if (!existsSync(this.lockDir)) return null;
    try {
      const parsed = JSON.parse(readFileSync(this.metadataPath, 'utf8')) as FenceRecord;
      if (parsed.owner !== 'browser' && parsed.owner !== 'cli') return null;
      if (typeof parsed.nonce !== 'string' || typeof parsed.generation !== 'number') return null;
      return parsed;
    } catch {
      // Partially created metadata: uncertain, never trusted.
      return null;
    }
  }

  /** True when a lock directory exists but has no valid record. */
  isUncertain(): boolean {
    return existsSync(this.lockDir) && this.current() === null;
  }

  acquire(owner: 'browser' | 'cli', nonce: string = randomUUID()): boolean {
    if (existsSync(this.lockDir)) return false;
    mkdirSync(this.fenceDir, { recursive: true });
    try {
      mkdirSync(this.lockDir);
    } catch {
      return false;
    }
    const generation = this.nextGeneration();
    writeFileSync(
      this.metadataPath,
      JSON.stringify({
        owner,
        nonce,
        generation,
        acquiredAt: new Date().toISOString(),
      }),
    );
    return true;
  }

  release(owner: 'browser' | 'cli', nonce: string): boolean {
    const current = this.current();
    if (!current || current.owner !== owner || current.nonce !== nonce) return false;
    rmSync(this.lockDir, { recursive: true, force: true });
    return true;
  }

  private nextGeneration(): number {
    const counterPath = join(this.fenceDir, 'generation');
    let next = 1;
    if (existsSync(counterPath)) {
      const parsed = Number.parseInt(readFileSync(counterPath, 'utf8'), 10);
      if (Number.isFinite(parsed)) next = parsed + 1;
    }
    writeFileSync(counterPath, String(next));
    return next;
  }
}
