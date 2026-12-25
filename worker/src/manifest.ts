import { readFileSync } from 'node:fs';

/**
 * Shared-profile manifest validation (task 09.1 preflight).
 * Pure validation of the owner-supplied manifest against
 * the 03.7 mount policy: identical host/container paths,
 * profile read-only, only sessions/memory writable, fence
 * outside the profile, no home/SSH/Docker-socket sources.
 * This module never reads profile contents.
 */
export interface ManifestEntry {
  readonly source: string;
  readonly target: string;
  readonly readOnly: boolean;
}

export interface ProfileManifest {
  readonly agentDir: ManifestEntry;
  readonly sessionsDir: ManifestEntry;
  readonly memoryDirs: readonly ManifestEntry[];
  readonly projectRoots: readonly ManifestEntry[];
  readonly fenceDir: string;
}

const FORBIDDEN_PREFIXES = ['/root', '/home', '/Users', '/var/run/docker.sock', '/.ssh'];

function checkEntry(entry: ManifestEntry, writable: boolean, label: string): string | null {
  if (!entry.source.startsWith('/') || !entry.target.startsWith('/'))
    return `${label}: paths must be absolute`;
  if (entry.source !== entry.target) return `${label}: host and container paths must be identical`;
  if (
    FORBIDDEN_PREFIXES.some(
      (prefix) => entry.source === prefix || entry.source.startsWith(prefix + '/'),
    )
  ) {
    return `${label}: forbidden source ${entry.source}`;
  }
  if (writable && entry.readOnly) return `${label}: writable state must be read-write`;
  if (!writable && !entry.readOnly) return `${label}: must be read-only`;
  return null;
}

export function validateManifest(manifest: ProfileManifest): string[] {
  const errors: string[] = [];
  const push = (error: string | null): void => {
    if (error) errors.push(error);
  };
  push(checkEntry(manifest.agentDir, false, 'agentDir'));
  push(checkEntry(manifest.sessionsDir, true, 'sessionsDir'));
  manifest.memoryDirs.forEach((entry, index) =>
    push(checkEntry(entry, true, `memoryDirs[${index}]`)),
  );
  manifest.projectRoots.forEach((entry, index) =>
    push(checkEntry(entry, false, `projectRoots[${index}]`)),
  );
  if (!manifest.fenceDir.startsWith('/')) errors.push('fenceDir must be absolute');
  if (
    manifest.fenceDir.startsWith(manifest.agentDir.source + '/') ||
    manifest.fenceDir === manifest.agentDir.source
  ) {
    errors.push('fenceDir must be outside the profile');
  }
  return errors;
}

export function loadManifest(path: string): ProfileManifest {
  return JSON.parse(readFileSync(path, 'utf8')) as ProfileManifest;
}
