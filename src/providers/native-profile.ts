import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MemoryRecord } from '../api/routes/native-memory.js';

/**
 * Real profile-backed providers (04.9e7c). Resources are
 * discovered from the Pi agent directory on disk (skills,
 * extensions, prompt templates); memory comes from an
 * explicit JSON fixture directory. Nothing is fabricated:
 * missing directories yield empty lists, and memory writes
 * against a read-only fixture are rejected.
 */

function describeFile(file: string, fallback: string): { name: string; description: string } {
  try {
    const head = readFileSync(file, 'utf8').slice(0, 2048);
    const nameMatch = head.match(/^---\s*\n[\s\S]*?^name:\s*(.+)$/m);
    const descMatch = head.match(/^description:\s*(.+)$/m);
    return {
      name: nameMatch?.[1]?.trim() ?? fallback,
      description: descMatch?.[1]?.trim() ?? '',
    };
  } catch {
    return { name: fallback, description: '' };
  }
}

export function scanProfileResources(agentDir: string): Record<string, unknown>[] {
  const resources: Record<string, unknown>[] = [];
  const addDir = (sub: string, kind: string, pattern: RegExp): void => {
    const dir = join(agentDir, sub);
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const file = entry.isDirectory() ? join(dir, entry.name, 'SKILL.md') : join(dir, entry.name);
      if (!pattern.test(entry.name)) continue;
      if (entry.isDirectory() && !existsSync(file)) continue;
      const described = describeFile(file, entry.name.replace(/\.(md|ts|js)$/, ''));
      resources.push({ kind, name: described.name, description: described.description });
    }
  };
  addDir('skills', 'skill', /.*/);
  addDir('extensions', 'extension', /\.(ts|js)$/);
  addDir('prompts', 'prompt-template', /\.md$/);
  return resources;
}

export function createProfileResourceProvider(agentDir: string): () => Record<string, unknown>[] {
  return () => scanProfileResources(agentDir);
}

export function scanProfileSkills(
  agentDir: string,
): readonly { name: string; description: string }[] {
  return scanProfileResources(agentDir)
    .filter((resource) => resource['kind'] === 'skill')
    .map((resource) => ({
      name: typeof resource['name'] === 'string' ? resource['name'] : '',
      description: typeof resource['description'] === 'string' ? resource['description'] : '',
    }));
}

export interface FixtureMemoryProvider {
  list(): MemoryRecord[];
  search(query: string): MemoryRecord[];
  recall(id: string): MemoryRecord | null;
  update(id: string, text: string): MemoryRecord;
}

/** Read-only memory fixture provider. Each *.json file in
 *  the fixture directory is one record {id, text, ...}. */
export function createFixtureMemoryProvider(fixtureDir: string | undefined): FixtureMemoryProvider {
  const load = (): MemoryRecord[] => {
    if (!fixtureDir || !existsSync(fixtureDir)) return [];
    const records: MemoryRecord[] = [];
    for (const name of readdirSync(fixtureDir)
      .filter((n) => n.endsWith('.json'))
      .sort()) {
      try {
        const parsed = JSON.parse(
          readFileSync(join(fixtureDir, name), 'utf8'),
        ) as Partial<MemoryRecord>;
        if (typeof parsed.id === 'string' && typeof parsed.text === 'string') {
          records.push({
            id: parsed.id,
            text: parsed.text,
            revision: typeof parsed.revision === 'number' ? parsed.revision : 1,
            updatedAt: parsed.updatedAt ?? '1970-01-01T00:00:00.000Z',
          });
        }
      } catch {
        // Skip malformed fixture files rather than fabricating.
      }
    }
    return records;
  };
  return {
    list: load,
    search: (query) =>
      load().filter((record) => record.text.toLowerCase().includes(query.toLowerCase())),
    recall: (id) => load().find((record) => record.id === id) ?? null,
    update: () => {
      throw new Error('memory fixture is read-only');
    },
  };
}
