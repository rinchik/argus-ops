import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * Native media staging (task 06.2). Per-task staging area
 * with hash, MIME sniffing, and size bounds. SVG and
 * unknown types are rejected so previews can never execute
 * markup. Abandoned staging older than the TTL is swept.
 */
export const MAX_STAGED_BYTES = 10 * 1024 * 1024;

export interface StagedMedia {
  readonly id: string;
  readonly taskId: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly createdAt: number;
}

export class MediaStagingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaStagingError';
  }
}

export function sniffMime(data: Buffer): string | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (data.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (data.includes(0)) return null;
  return 'text/plain';
}

export class MediaStaging {
  constructor(
    private readonly root: string,
    private readonly ttlMs = 15 * 60 * 1000,
  ) {}

  stage(taskId: string, data: Buffer): StagedMedia {
    if (data.length === 0) throw new MediaStagingError('media is empty');
    if (data.length > MAX_STAGED_BYTES) throw new MediaStagingError('media exceeds size bound');
    const mimeType = sniffMime(data);
    if (!mimeType || mimeType === 'image/svg+xml')
      throw new MediaStagingError('media type not supported');
    const sha256 = createHash('sha256').update(data).digest('hex');
    const id = `${taskId}-${sha256.slice(0, 16)}`;
    const dir = join(this.root, taskId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, id), data);
    return { id, taskId, mimeType, sizeBytes: data.length, sha256, createdAt: Date.now() };
  }

  read(taskId: string, id: string): { mimeType: string; data: Buffer } {
    const path = join(this.root, taskId, id);
    if (!existsSync(path) || !statSync(path).isFile())
      throw new MediaStagingError('staged media not found');
    const data = readFileSync(path);
    const mimeType = sniffMime(data);
    if (!mimeType) throw new MediaStagingError('media type not supported');
    return { mimeType, data };
  }

  sweepAbandoned(now = Date.now()): number {
    let removed = 0;
    if (!existsSync(this.root)) return 0;
    for (const taskDir of readdirSync(this.root)) {
      const dir = join(this.root, taskDir);
      try {
        if (statSync(dir).isDirectory() && now - statSync(dir).mtimeMs > this.ttlMs) {
          rmSync(dir, { recursive: true, force: true });
          removed += 1;
        }
      } catch {
        // Best-effort sweep.
      }
    }
    return removed;
  }
}
