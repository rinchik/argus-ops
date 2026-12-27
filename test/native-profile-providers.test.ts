import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createFixtureMemoryProvider,
  scanProfileResources,
  scanProfileSkills,
} from '../src/providers/native-profile.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('profile resource provider (04.9e7c)', () => {
  it('discovers skills, extensions, and prompt templates from disk', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-profile-'));
    mkdirSync(join(dir, 'skills', 'homelab'), { recursive: true });
    writeFileSync(
      join(dir, 'skills', 'homelab', 'SKILL.md'),
      '---\nname: homelab\ndescription: Homelab helpers\n---\n# body\n',
    );
    mkdirSync(join(dir, 'extensions'), { recursive: true });
    writeFileSync(join(dir, 'extensions', 'notify.ts'), 'export {};\n');
    mkdirSync(join(dir, 'prompts'), { recursive: true });
    writeFileSync(join(dir, 'prompts', 'review.md'), '# review\n');
    const resources = scanProfileResources(dir);
    expect(resources.map((r) => r['name'])).toEqual(['homelab', 'notify', 'review']);
    expect(scanProfileSkills(dir)).toEqual([{ name: 'homelab', description: 'Homelab helpers' }]);
    expect(scanProfileResources(join(dir, 'missing'))).toEqual([]);
  });
});

describe('fixture memory provider (04.9e7c)', () => {
  it('lists and searches JSON fixture records; updates are rejected', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-memory-'));
    writeFileSync(
      join(dir, 'a.json'),
      JSON.stringify({
        id: 'mem-a',
        text: 'Synthetic homelab note',
        revision: 2,
        updatedAt: '2026-12-26T00:00:00.000Z',
      }),
    );
    writeFileSync(join(dir, 'bad.json'), '{not json');
    const provider = createFixtureMemoryProvider(dir);
    expect(provider.list()).toHaveLength(1);
    expect(provider.search('HOMELAB')).toHaveLength(1);
    expect(provider.search('absent')).toHaveLength(0);
    expect(provider.recall('mem-a')?.text).toBe('Synthetic homelab note');
    expect(() => provider.update('mem-a', 'changed')).toThrow('read-only');
  });

  it('returns empty when no fixture directory is configured', () => {
    expect(createFixtureMemoryProvider(undefined).list()).toEqual([]);
  });
});
