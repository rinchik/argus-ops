import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertMountManifest,
  validateMountManifest,
  type MountManifest,
} from '../worker/src/mount-policy.js';

const valid: MountManifest = JSON.parse(
  readFileSync('docker/worker-fixture/manifest.json', 'utf8'),
) as MountManifest;

describe('worker mount policy (03.7)', () => {
  it('accepts the synthetic fixture manifest', () => {
    expect(validateMountManifest(valid)).toEqual([]);
    expect(() => assertMountManifest(valid)).not.toThrow();
  });

  it('rejects missing/relative sources (no auto-created empty store)', () => {
    expect(
      validateMountManifest({ ...valid, agentDir: { ...valid.agentDir, source: '' } }),
    ).toContain('agentDir: source must be an explicit absolute path');
    expect(
      validateMountManifest({
        ...valid,
        sessionsDir: { ...valid.sessionsDir, source: 'sessions' },
      }),
    ).toContain('sessionsDir: source must be an explicit absolute path');
  });

  it('rejects host/container path mismatch', () => {
    expect(
      validateMountManifest({
        ...valid,
        projectRoots: [{ ...valid.projectRoots[0]!, target: '/other' }],
      }),
    ).toContain('projectRoots[0]: host and container paths must match exactly');
  });

  it('rejects writable profile and read-only sessions', () => {
    expect(
      validateMountManifest({ ...valid, agentDir: { ...valid.agentDir, readOnly: false } }),
    ).toContain('agentDir: must be read-only');
    expect(
      validateMountManifest({ ...valid, sessionsDir: { ...valid.sessionsDir, readOnly: true } }),
    ).toContain('sessionsDir: must be writable');
  });

  it('rejects home, SSH, and Docker socket sources', () => {
    for (const source of ['/Users/owner', '/home/owner/.ssh', '/var/run/docker.sock']) {
      const issues = validateMountManifest({
        ...valid,
        projectRoots: [{ source, target: source, readOnly: true }],
      });
      expect(issues.some((issue) => issue.includes('forbidden source'))).toBe(true);
    }
  });

  it('requires the fence directory outside the profile', () => {
    expect(validateMountManifest({ ...valid, fenceDir: '/synthetic/pi-agent/fence' })).toContain(
      'fenceDir: must be independent of the profile directory',
    );
  });
});
