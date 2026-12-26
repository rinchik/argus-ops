import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { z } from 'zod';

/**
 * Scoped shared-profile mount manifest validation (03.7/09.1).
 * This is a lexical policy check, not proof of realpath, bind modes,
 * ownership, credential masks or a compatible shared filesystem.
 * Those checks are required before a real profile is attached.
 */
export interface MountEntry {
  readonly source: string;
  readonly target: string;
  readonly readOnly: boolean;
}

export interface MountManifest {
  readonly agentDir: MountEntry;
  readonly sessionsDir: MountEntry;
  readonly memoryDirs: readonly MountEntry[];
  readonly projectRoots: readonly MountEntry[];
  readonly fenceDir: string;
}

const entrySchema = z
  .object({ source: z.string(), target: z.string(), readOnly: z.boolean() })
  .strict();
const manifestSchema = z
  .object({
    agentDir: entrySchema,
    sessionsDir: entrySchema,
    memoryDirs: z.array(entrySchema),
    projectRoots: z.array(entrySchema),
    fenceDir: z.string(),
  })
  .strict();

function within(path: string, directory: string): boolean {
  const foldedPath = path.toLowerCase();
  const foldedDirectory = directory.toLowerCase();
  return foldedPath === foldedDirectory || foldedPath.startsWith(`${foldedDirectory}/`);
}

function overlaps(a: string, b: string): boolean {
  return within(a, b) || within(b, a);
}

function forbiddenSource(path: string): boolean {
  // A scoped directory under a home or volume is permitted. The home
  // itself, entire volumes, and credential/privileged paths are not.
  return (
    path === '/' ||
    /^\/(?:Users|home|Volumes)(?:\/[^/]+)?$/i.test(path) ||
    within(path, '/root') ||
    within(path, '/var/run') ||
    within(path, '/private/var/run') ||
    within(path, '/run') ||
    /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.kube|Keychains|docker\.sock)(?:\/|$)/i.test(path)
  );
}

function pathIssue(label: string, path: string): string | null {
  if (!posix.isAbsolute(path)) return `${label}: source must be an explicit absolute path`;
  if (
    path.includes('\0') ||
    posix.normalize(path) !== path ||
    (path !== '/' && path.endsWith('/'))
  ) {
    return `${label}: path must be canonical`;
  }
  if (forbiddenSource(path)) return `${label}: forbidden source`;
  return null;
}

export function validateMountManifest(manifest: MountManifest): string[] {
  const parsed = manifestSchema.safeParse(manifest);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => `invalid manifest field: ${issue.path.join('.')}`);
  }
  const issues: string[] = [];
  const checkEntry = (label: string, entry: MountEntry, expectedWritable: boolean): void => {
    const issue = pathIssue(label, entry.source);
    if (issue) issues.push(issue);
    if (!posix.isAbsolute(entry.target))
      issues.push(`${label}: target must be an explicit absolute path`);
    if (entry.source !== entry.target)
      issues.push(`${label}: host and container paths must match exactly`);
    if (expectedWritable && entry.readOnly) issues.push(`${label}: must be writable`);
    if (!expectedWritable && !entry.readOnly) issues.push(`${label}: must be read-only`);
  };

  checkEntry('agentDir', manifest.agentDir, false);
  checkEntry('sessionsDir', manifest.sessionsDir, true);
  manifest.memoryDirs.forEach((entry, i) => checkEntry(`memoryDirs[${i}]`, entry, true));
  manifest.projectRoots.forEach((entry, i) => checkEntry(`projectRoots[${i}]`, entry, false));
  const fenceIssue = pathIssue('fenceDir', manifest.fenceDir);
  if (fenceIssue) issues.push(fenceIssue);

  const writable = [manifest.sessionsDir, ...manifest.memoryDirs];
  for (const [index, entry] of writable.entries()) {
    if (within(manifest.agentDir.source, entry.source)) {
      issues.push('writable state must not contain or replace the profile directory');
    }
    if (writable.slice(index + 1).some((other) => overlaps(other.source, entry.source))) {
      issues.push('writable state directories must not overlap');
    }
  }
  const profileMounts = [manifest.agentDir, ...writable];
  if (profileMounts.some((entry) => overlaps(entry.source, manifest.fenceDir))) {
    issues.push('fenceDir: must be independent of the profile directory');
  }
  for (const project of manifest.projectRoots) {
    if (profileMounts.some((entry) => overlaps(entry.source, project.source))) {
      issues.push('project roots must not overlap profile or writable state directories');
    }
    if (overlaps(project.source, manifest.fenceDir)) {
      issues.push('fenceDir: must be independent of project roots');
    }
  }
  return issues;
}

export function loadMountManifest(path: string): MountManifest {
  return manifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export function assertMountManifest(manifest: MountManifest): void {
  const issues = validateMountManifest(manifest);
  if (issues.length > 0) {
    throw new Error(`invalid profile mount manifest: ${issues.join('; ')}`);
  }
}
