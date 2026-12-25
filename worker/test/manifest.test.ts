import { describe, expect, it } from 'vitest';
import { validateManifest, type ProfileManifest } from '../src/manifest.js';

const good: ProfileManifest = {
  agentDir: { source: '/pi/agent', target: '/pi/agent', readOnly: true },
  sessionsDir: { source: '/pi/agent/sessions', target: '/pi/agent/sessions', readOnly: false },
  memoryDirs: [{ source: '/pi/agent/memory', target: '/pi/agent/memory', readOnly: false }],
  projectRoots: [{ source: '/work/project', target: '/work/project', readOnly: true }],
  fenceDir: '/argus/fence',
};

describe('profile manifest validation (09.1)', () => {
  it('accepts the synthetic fixture shape', () => {
    expect(validateManifest(good)).toEqual([]);
  });

  it('rejects path drift, writable profile root, forbidden sources, and in-profile fence', () => {
    expect(
      validateManifest({ ...good, agentDir: { ...good.agentDir, target: '/other' } }),
    ).toHaveLength(1);
    expect(
      validateManifest({ ...good, agentDir: { ...good.agentDir, readOnly: false } }),
    ).toHaveLength(1);
    expect(
      validateManifest({
        ...good,
        projectRoots: [{ source: '/home/user/x', target: '/home/user/x', readOnly: true }],
      }),
    ).toHaveLength(1);
    expect(validateManifest({ ...good, fenceDir: '/pi/agent/fence' })).toHaveLength(1);
  });
});
