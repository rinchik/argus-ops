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

  it('projects settings.json package sources, installed or not (P.2a)', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-resources-'));
    mkdirSync(join(dir, 'skills', 'direct-skill'), { recursive: true });
    writeFileSync(join(dir, 'skills', 'direct-skill', 'SKILL.md'), '# direct\n');
    mkdirSync(join(dir, 'npm', 'pi-memory'), { recursive: true });
    writeFileSync(
      join(dir, 'npm', 'pi-memory', 'package.json'),
      '{"name":"pi-memory","version":"0.4.2"}',
    );
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({
        packages: ['npm:pi-memory', 'git:github.com/example/remote-pkg', 'npm:missing-pkg'],
      }),
    );
    const rows = discoverResources({ global: dir });
    expect(rows.some((r) => r.kind === 'skill' && r.name === 'direct-skill')).toBe(true);
    const configured = rows.filter((r) => r.provenance === 'settings.json packages');
    expect(configured.map((r) => r.name).sort()).toEqual([
      'git:github.com/example/remote-pkg',
      'npm:missing-pkg',
      'npm:pi-memory',
    ]);
    expect(configured.find((r) => r.name === 'npm:pi-memory')?.status).toBe('active');
    expect(configured.find((r) => r.name === 'npm:missing-pkg')?.status).toBe('unknown');
  });
});
