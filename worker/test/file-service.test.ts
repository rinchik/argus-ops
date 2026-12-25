import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileService } from '../src/file-service.js';

let dir: string;
let service: FileService;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function setup(approve = () => true) {
  dir = mkdtempSync(join(tmpdir(), 'argus-files-'));
  mkdirSync(join(dir, 'project'), { recursive: true });
  writeFileSync(join(dir, 'project', 'hello.txt'), 'hello world');
  writeFileSync(join(dir, 'project', '.env'), 'SECRET=1');
  service = new FileService({ roots: [join(dir, 'project')], secret: 'test-secret', approve });
  return service;
}

describe('FileService (06.1)', () => {
  it('lists and reads via opaque handles, hides protected files', () => {
    const svc = setup();
    const root = svc.rootHandles()[0];
    if (!root) throw new Error('no root');
    const entries = svc.list(root.handle);
    expect(entries.map((e) => e.name)).toEqual(['hello.txt']);
    const file = entries[0];
    if (!file) throw new Error('no entry');
    expect(svc.read(file.handle).content).toBe('hello world');
  });

  it('denies forged handles, outside roots, symlinks escaping roots, and unapproved writes', () => {
    const svc = setup();
    const root = svc.rootHandles()[0];
    if (!root) throw new Error('no root');
    expect(() => svc.list(`${root.handle}x`)).toThrow(/signature/);
    symlinkSync('/etc', join(dir, 'project', 'escape'));
    const escape = svc.list(svc.rootHandles()[0]!.handle).find((e) => e.name === 'escape');
    expect(escape).toBeDefined();
    expect(() => svc.list(escape!.handle)).toThrow(/outside allowed roots/);
    const denied = new FileService({
      roots: [join(dir, 'project')],
      secret: 'test-secret',
      approve: () => false,
    });
    const deniedRoot = denied.rootHandles()[0]!;
    expect(() => denied.write(deniedRoot.handle, 'x')).toThrow(/approval/);
  });
});
