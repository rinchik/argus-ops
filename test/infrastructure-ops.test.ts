import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Diagnostics } from '../src/ops/diagnostics.js';
import { MaintenanceService } from '../src/ops/maintenance.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('infrastructure ops (07.5)', () => {
  it('tails logs read-only and rejects traversal names', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-ops-'));
    writeFileSync(join(dir, 'service.log'), 'line 1\nline 2\n');
    const diagnostics = new Diagnostics({ logRoot: dir });
    expect(diagnostics.logTail('service.log').lines).toContain('line 2');
    expect(() => diagnostics.logTail('../secret')).toThrow(/invalid log name/);
  });

  it('denied maintenance has zero effects; exact approval applies once', () => {
    const applied: string[] = [];
    const audited: string[] = [];
    const maintenance = new MaintenanceService({
      approve: (target, action) => target === 'fixture-service' && action === 'restart',
      audit: (entry) => {
        audited.push(`${entry.target}:${entry.action}`);
      },
      apply: (target, action) => {
        applied.push(`${target}:${action}`);
      },
    });
    expect(maintenance.perform('fixture-service', 'delete')).toMatchObject({ ok: false });
    expect(applied).toEqual([]);
    expect(maintenance.perform('fixture-service', 'restart')).toEqual({ ok: true });
    expect(applied).toEqual(['fixture-service:restart']);
    expect(audited).toEqual(['fixture-service:restart']);
  });
});
