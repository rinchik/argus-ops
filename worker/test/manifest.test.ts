import { describe, expect, it } from 'vitest';
import { validateManifest, type ProfileManifest } from '../src/manifest.js';
import { validateMountManifest } from '../src/mount-policy.js';

const entry = (path: string, readOnly: boolean) => ({ source: path, target: path, readOnly });
const good: ProfileManifest = {
  agentDir: entry('/pi/agent', true),
  sessionsDir: entry('/pi/agent/sessions', false),
  memoryDirs: [entry('/pi/agent/memory', false)],
  projectRoots: [entry('/work/project', true)],
  fenceDir: '/argus/fence',
};

describe('profile manifest validation (09.1)', () => {
  it('accepts the synthetic fixture shape and approved scoped Mac profile paths', () => {
    expect(validateManifest(good)).toEqual([]);
    const mac: ProfileManifest = {
      agentDir: entry('/Users/operator/.pi/agent', true),
      sessionsDir: entry('/Users/operator/.pi/agent/sessions', false),
      memoryDirs: [entry('/Users/operator/.pi/agent/memory', false)],
      projectRoots: [entry('/Volumes/Projects/workspace/project', true)],
      fenceDir: '/Users/operator/.argus/fence',
    };
    expect(validateManifest(mac)).toEqual([]);
    expect(validateMountManifest(mac)).toEqual([]);
  });

  it('rejects path drift, writable profile root, forbidden sources, and in-profile fence', () => {
    expect(
      validateManifest({ ...good, agentDir: { ...good.agentDir, target: '/other' } }),
    ).not.toEqual([]);
    expect(
      validateManifest({ ...good, agentDir: { ...good.agentDir, readOnly: false } }),
    ).not.toEqual([]);
    expect(validateManifest({ ...good, fenceDir: '/pi/agent/fence' })).not.toEqual([]);
    for (const path of [
      '/Users',
      '/Users/operator',
      '/users/OPERATOR',
      '/home/user',
      '/Users/operator/.ssh',
      '/var/run/docker.sock',
      '/',
    ]) {
      expect(validateManifest({ ...good, projectRoots: [entry(path, true)] })).toContain(
        'projectRoots[0]: forbidden source',
      );
    }
  });

  it('rejects canonical path bypasses and writable roots overlapping the protected profile', () => {
    for (const path of ['/Users/operator/.pi/../.ssh', '//Users/operator/.pi', '/pi/agent/']) {
      expect(validateManifest({ ...good, agentDir: entry(path, true) })).toContain(
        'agentDir: path must be canonical',
      );
    }
    expect(validateManifest({ ...good, memoryDirs: [entry('/pi', false)] })).toContain(
      'writable state must not contain or replace the profile directory',
    );
    expect(
      validateManifest({ ...good, memoryDirs: [entry('/pi/agent/sessions/cache', false)] }),
    ).toContain('writable state directories must not overlap');
    expect(validateManifest({ ...good, projectRoots: [entry('/pi/agent', true)] })).toContain(
      'project roots must not overlap profile or writable state directories',
    );
    expect(validateManifest({ ...good, fenceDir: '/work/project/fence' })).toContain(
      'fenceDir: must be independent of project roots',
    );
  });

  it('rejects malformed runtime manifest rather than permitting a non-boolean mode', () => {
    const malformed = {
      ...good,
      agentDir: { ...good.agentDir, readOnly: 'true' },
    } as unknown as ProfileManifest;
    expect(validateManifest(malformed)).not.toEqual([]);
  });
});
