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

  it('round-trips binary bytes, refuses overwrite without the flag, and creates under a parent', () => {
    const svc = setup();
    const root = svc.rootHandles()[0];
    if (!root) throw new Error('no root');
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x41]);
    const created = svc.createIn(root.handle, 'img.png', bytes);
    expect(created.name).toBe('img.png');
    expect(svc.readBytes(created.handle).bytes).toEqual(bytes);
    expect(() => svc.read(created.handle)).toThrow(/binary/);
    expect(() => svc.createIn(root.handle, 'img.png', bytes)).toThrow(/already exists/);
    expect(() => svc.createIn(root.handle, '../evil.png', bytes)).toThrow(/single path segment/);
    svc.createIn(root.handle, 'img.png', Buffer.from([1, 2, 3]), { overwrite: true });
    expect(svc.readBytes(created.handle).bytes).toEqual(Buffer.from([1, 2, 3]));
    expect(() => svc.writeBytes(created.handle, bytes)).toThrow(/already exists/);
    svc.writeBytes(created.handle, bytes, { overwrite: true });
    expect(svc.readBytes(created.handle).bytes).toEqual(bytes);
    const denied = new FileService({
      roots: [join(dir, 'project')],
      secret: 'test-secret',
      approve: () => false,
    });
    expect(() => denied.createIn(denied.rootHandles()[0]!.handle, 'x.bin', bytes)).toThrow(
      /approval/,
    );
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
