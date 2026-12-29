import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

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
      // Root manifests describe the profile itself, not a package.
      if (
        kind === 'package' &&
        (entry.name === 'package.json' || entry.name === 'package-lock.json')
      ) {
        continue;
      }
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

/** Package sources declared in settings.json (P.2a): the
 *  profile is authoritative for which packages exist. A
 *  configured entry with no installed checkout is reported
 *  as unknown, never as active. */
function configuredPackages(globalDir: string): DiscoveredResource[] {
  let packages: string[] = [];
  try {
    const parsed = JSON.parse(readFileSync(join(globalDir, 'settings.json'), 'utf8')) as {
      packages?: unknown;
    };
    if (Array.isArray(parsed.packages)) {
      packages = parsed.packages.filter((v): v is string => typeof v === 'string' && v.length > 0);
    }
  } catch {
    return [];
  }
  return packages.map((entry) => {
    const bare = entry.replace(/^[a-z][a-z0-9+.-]*:/, '');
    // Git checkouts live at git/<host>/<owner>/<repo>.
    let gitPath = '';
    const gitMatch = /^(?:git:|ssh:\/\/)?(?:[^/@]+@)?([^/:]+)(?::\d+)?\/(.+)$/.exec(bare);
    if (gitMatch) gitPath = join('git', gitMatch[1]!, gitMatch[2]!.replace(/\.git$/, ''));
    const installed =
      existsSync(join(globalDir, 'npm', 'node_modules', bare)) ||
      existsSync(join(globalDir, 'npm', bare)) ||
      (gitPath !== '' && existsSync(join(globalDir, gitPath))) ||
      existsSync(join(globalDir, 'git', entry)) ||
      existsSync(isAbsolute(entry) ? entry : resolve(globalDir, entry));
    return {
      kind: 'package' as const,
      name: entry,
      scope: 'global' as const,
      status: installed ? ('active' as const) : ('unknown' as const),
      fingerprint: fingerprint(Buffer.from(entry)),
      provenance: 'settings.json packages',
      capability: 'configured package',
      issues: installed ? [] : ['configured but not installed in this profile'],
    };
  });
}

export function discoverResources(roots: {
  global: string;
  project?: string;
}): DiscoveredResource[] {
  const seen = new Set<string>();
  const rows: DiscoveredResource[] = [];
  const add = (row: DiscoveredResource): void => {
    const key = `${row.kind}:${row.name}:${row.provenance}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  };
  for (const row of [
    ...scanDir(roots.global, 'skills', 'skill', 'global'),
    ...scanDir(roots.global, 'extensions', 'extension', 'global'),
    ...scanDir(roots.global, 'prompts', 'prompt-template', 'global'),
    ...scanDir(roots.global, 'packages', 'package', 'global'),
    ...scanDir(roots.global, 'npm', 'package', 'global'),
    ...scanDir(roots.global, 'git', 'package', 'global'),
    ...configuredPackages(roots.global),
    ...(roots.project
      ? [
          ...scanDir(roots.project, '.pi/skills', 'skill', 'project'),
          ...scanDir(roots.project, '.pi/extensions', 'extension', 'project'),
        ]
      : []),
  ]) {
    add(row);
  }
  return rows;
}
