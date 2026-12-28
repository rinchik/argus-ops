import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateSessionCwd } from '../src/cwd-policy.js';
import { resolveSessionFile } from '../src/session-discovery.js';

describe('validateSessionCwd (09.1a4.2)', () => {
  it('accepts a real path inside an allowed root and rejects escapes', () => {
    const root = mkdtempSync(join(tmpdir(), 'argus-cwd-'));
    const project = join(root, 'project');
    mkdirSync(project);
    expect(validateSessionCwd(project, [root])).toBe(project);
    expect(validateSessionCwd(join(root, 'missing'), [root])).toBeNull();
    expect(validateSessionCwd('/etc', [root])).toBeNull();
    expect(validateSessionCwd(project, [])).toBeNull();
  });

  it('rejects symlinked cwds', () => {
    const root = mkdtempSync(join(tmpdir(), 'argus-cwd-link-'));
    const real = join(root, 'real');
    mkdirSync(real);
    const link = join(root, 'link');
    symlinkSync(real, link);
    expect(validateSessionCwd(link, [root])).toBeNull();
  });
});

describe('resolveSessionFile (09.1a4.2)', () => {
  it('rejects header-id mismatches and symlinked direct hits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'argus-sessions-'));
    const real = join(dir, 'real.jsonl');
    writeFileSync(
      real,
      JSON.stringify({ type: 'session', id: 'real-1' }) + '\n',
    );
    // Filename claims one id, header says another.
    writeFileSync(
      join(dir, 'claimed.jsonl'),
      JSON.stringify({ type: 'session', id: 'other' }) + '\n',
    );
    expect(resolveSessionFile(dir, 'claimed')).toBeNull();
    expect(resolveSessionFile(dir, 'real-1')).toBe(real);
    const link = join(dir, 'linked.jsonl');
    symlinkSync(real, link);
    expect(resolveSessionFile(dir, 'linked')).toBeNull();
  });
});
