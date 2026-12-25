import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MediaStaging } from '../src/media-staging.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('MediaStaging (06.2)', () => {
  it('stages sniffed media, rejects oversize/unknown, sweeps abandoned tasks', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-media-'));
    const staging = new MediaStaging(dir, 1000);
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('pixels'),
    ]);
    const staged = staging.stage('task-1', png);
    expect(staged.mimeType).toBe('image/png');
    expect(staging.read('task-1', staged.id).data).toEqual(png);
    expect(() => staging.stage('task-1', Buffer.from([0x00, 0x01, 0x02]))).toThrow(/not supported/);
    expect(() => staging.stage('task-1', Buffer.alloc(11 * 1024 * 1024, 65))).toThrow(/size bound/);
    expect(staging.sweepAbandoned(Date.now() + 5000)).toBe(1);
  });
});
