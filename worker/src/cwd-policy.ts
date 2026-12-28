import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';

/**
 * Session-cwd validation (09.1a4.2). A stored Pi session header
 * cwd is untrusted data: it is honored only when it resolves
 * (symlink-free final component) inside an explicitly allowed
 * project root. Anything else fails closed — callers must not
 * fall back to the sessions directory.
 */
export function validateSessionCwd(
  cwd: string,
  allowedRoots: readonly string[],
): string | null {
  if (allowedRoots.length === 0) return null;
  let resolved: string;
  try {
    if (lstatSync(cwd).isSymbolicLink()) return null;
    resolved = realpathSync(cwd);
  } catch {
    return null;
  }
  if (!existsSync(resolved)) return null;
  for (const root of allowedRoots) {
    try {
      const canonicalRoot = realpathSync(root);
      if (resolved === canonicalRoot || resolved.startsWith(canonicalRoot + sep)) {
        return resolved;
      }
    } catch {
      // An unreadable root cannot authorize a cwd.
    }
  }
  return null;
}
