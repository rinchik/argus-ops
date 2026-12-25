import { readFileSync } from 'node:fs';

/**
 * Scoped shared-profile mount manifest validation (task 03.7,
 * SHARED_PI_PROFILE_AND_HANDOFF P2). The manifest is explicit:
 * no auto-created empty bind sources, host and container paths
 * must match absolutely, the profile root is read-only, only
 * sessions/memory subdirectories are writable, and the
 * ownership fence lives outside the profile. Actual owner
 * manifests are kept outside Git; this validates shape only.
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

const FORBIDDEN_SOURCE_PATTERNS = [
  /^\/(Users|home)\//, // never mount a whole home tree
  /\/\.ssh(\/|$)/,
  /docker\.sock/,
  /^\/var\/run\//,
];

export function validateMountManifest(manifest: MountManifest): string[] {
  const issues: string[] = [];
  const checkEntry = (label: string, entry: MountEntry, expectedWritable: boolean): void => {
    if (!entry.source || !entry.source.startsWith('/')) {
      issues.push(`${label}: source must be an explicit absolute path`);
    }
    if (!entry.target || !entry.target.startsWith('/')) {
      issues.push(`${label}: target must be an explicit absolute path`);
    }
    if (entry.source && entry.source === entry.target) {
      // same absolute path on host and in container (required)
    } else if (entry.source && entry.target && entry.source !== entry.target) {
      issues.push(`${label}: host and container paths must match exactly`);
    }
    if (expectedWritable && entry.readOnly) {
      issues.push(`${label}: must be writable`);
    }
    if (!expectedWritable && !entry.readOnly) {
      issues.push(`${label}: must be read-only`);
    }
    for (const pattern of FORBIDDEN_SOURCE_PATTERNS) {
      if (pattern.test(entry.source)) issues.push(`${label}: forbidden source ${entry.source}`);
    }
  };

  checkEntry('agentDir', manifest.agentDir, false);
  checkEntry('sessionsDir', manifest.sessionsDir, true);
  manifest.memoryDirs.forEach((entry, i) => checkEntry(`memoryDirs[${i}]`, entry, true));
  manifest.projectRoots.forEach((entry, i) => checkEntry(`projectRoots[${i}]`, entry, false));

  if (!manifest.fenceDir || !manifest.fenceDir.startsWith('/')) {
    issues.push('fenceDir: must be an explicit absolute path');
  } else if (
    manifest.agentDir.source &&
    (manifest.fenceDir === manifest.agentDir.source ||
      manifest.fenceDir.startsWith(manifest.agentDir.source + '/'))
  ) {
    issues.push('fenceDir: must be independent of the profile directory');
  }
  return issues;
}

export function loadMountManifest(path: string): MountManifest {
  return JSON.parse(readFileSync(path, 'utf8')) as MountManifest;
}

export function assertMountManifest(manifest: MountManifest): void {
  const issues = validateMountManifest(manifest);
  if (issues.length > 0) {
    throw new Error(`invalid profile mount manifest: ${issues.join('; ')}`);
  }
}
