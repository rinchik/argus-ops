import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverResources } from '../src/resource-service.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('worker resource discovery (05.5)', () => {
  it('fingerprints rows and fails unknown executables closed', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-resources-'));
    mkdirSync(join(dir, 'skills'), { recursive: true });
    mkdirSync(join(dir, 'extensions'), { recursive: true });
    mkdirSync(join(dir, 'packages', 'demo-pkg'), { recursive: true });
    writeFileSync(join(dir, 'skills', 'helper.md'), '# helper\n');
    writeFileSync(join(dir, 'extensions', 'tool.ts'), 'export {};\n');
    const script = join(dir, 'extensions', 'runner.sh');
    writeFileSync(script, '#!/bin/sh\necho hi\n');
    chmodSync(script, 0o755);
    writeFileSync(join(dir, 'auth.json'), '{"secret":"never-read"}');
    writeFileSync(
      join(dir, 'packages', 'demo-pkg', 'package.json'),
      '{"name":"demo-pkg","version":"1.0.0"}',
    );
    const rows = discoverResources({ global: dir });
    expect(rows.map((r) => r.name).sort()).toEqual(['demo-pkg', 'helper', 'runner', 'tool']);
    const runner = rows.find((r) => r.name === 'runner');
    expect(runner?.status).toBe('unknown');
    expect(runner?.issues[0]).toMatch(/not reviewed/);
    expect(rows.every((r) => r.fingerprint.startsWith('sha256:'))).toBe(true);
    expect(rows.some((r) => r.name === 'auth.json')).toBe(false);
  });
});
