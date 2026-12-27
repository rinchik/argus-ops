import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Worker resource discovery (task 05.5). Read-only scan of a
 * Pi agent dir: skills, extensions, prompt templates, and
 * package manifests. Every row carries a SHA-256 fingerprint
 * and a status; unknown executables fail classification and
 * are never installed or started. Credential files are never
 * read.
 */
export type ResourceStatus = 'active' | 'disabled' | 'incompatible' | 'unknown';

export interface DiscoveredResource {
  readonly kind: 'skill' | 'extension' | 'prompt-template' | 'package';
  readonly name: string;
  readonly scope: 'global' | 'project';
  readonly status: ResourceStatus;
  readonly fingerprint: string;
  readonly provenance: string;
  readonly capability: string;
  readonly issues: readonly string[];
}

const CREDENTIAL_FILES = new Set(['auth.json', 'models-store.json', 'settings.json']);

function fingerprint(data: Buffer): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

function scanDir(
  root: string,
  subdir: string,
  kind: DiscoveredResource['kind'],
  scope: 'global' | 'project',
): DiscoveredResource[] {
  const dir = join(root, subdir);
  if (!existsSync(dir)) return [];
  const rows: DiscoveredResource[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (CREDENTIAL_FILES.has(entry.name)) continue;
    const path = join(dir, entry.name);
    try {
      if (entry.isDirectory()) {
        if (kind === 'skill') {
          const skillFile = join(path, 'SKILL.md');
          if (existsSync(skillFile)) {
            const bytes = readFileSync(skillFile);
            rows.push({
              kind,
              name: entry.name,
              scope,
              status: 'active',
              fingerprint: fingerprint(bytes),
              provenance: `${scope} ${subdir}`,
              capability: kind,
              issues: [],
            });
          }
        }
        const manifest = join(path, 'package.json');
        if (existsSync(manifest)) {
          const bytes = readFileSync(manifest);
          const parsed = JSON.parse(bytes.toString('utf8')) as { name?: string; version?: string };
          rows.push({
            kind: 'package',
            name: parsed.name ?? entry.name,
            scope,
            status: 'active',
            fingerprint: fingerprint(bytes),
            provenance: `${scope} package dir`,
            capability: 'package manifest',
            issues: [],
          });
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const bytes = readFileSync(path);
      const isExecutable = (statSync(path).mode & 0o111) !== 0;
      const hasShebang = bytes.subarray(0, 2).toString('utf8') === '#!';
      const status: ResourceStatus =
        kind === 'extension' && (isExecutable || hasShebang) ? 'unknown' : 'active';
      rows.push({
        kind,
        name: entry.name.replace(/\.[a-z0-9]+$/i, ''),
        scope,
        status,
        fingerprint: fingerprint(bytes),
        provenance: `${scope} ${subdir}`,
        capability: kind === 'extension' ? 'extension entry' : kind,
        issues: status === 'unknown' ? ['unknown executable: not reviewed'] : [],
      });
    } catch {
      rows.push({
        kind,
        name: entry.name,
        scope,
        status: 'incompatible',
        fingerprint: 'sha256:unreadable',
        provenance: `${scope} ${subdir}`,
        capability: kind,
        issues: ['unreadable'],
      });
    }
  }
  return rows;
}

export function discoverResources(roots: {
  global: string;
  project?: string;
}): DiscoveredResource[] {
  return [
    ...scanDir(roots.global, 'skills', 'skill', 'global'),
    ...scanDir(roots.global, 'extensions', 'extension', 'global'),
    ...scanDir(roots.global, 'prompts', 'prompt-template', 'global'),
    ...scanDir(roots.global, 'packages', 'package', 'global'),
    ...(roots.project
      ? [
          ...scanDir(roots.project, '.pi/skills', 'skill', 'project'),
          ...scanDir(roots.project, '.pi/extensions', 'extension', 'project'),
        ]
      : []),
  ];
}
