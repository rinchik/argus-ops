import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Bounded, root-contained recursive Pi session discovery
 * (09.1a1). Pi 1.12 writes sessions under nested default
 * subdirectories, so every lookup must walk the tree — not
 * only the top level. The walk never follows symlinks,
 * caps depth and file count, and only returns paths built
 * by joining names under the configured root. A missing or
 * unreadable directory yields no results (fail closed by
 * callers; never a guessed fallback path).
 */
export const MAX_SESSION_FILES = 2_000;
export const MAX_SESSION_DEPTH = 8;

export function* walkSessionFiles(dir: string, depth = 0, seen = { count: 0 }): Generator<string> {
  if (depth > MAX_SESSION_DEPTH || seen.count >= MAX_SESSION_FILES) return;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (seen.count >= MAX_SESSION_FILES) return;
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      yield* walkSessionFiles(path, depth + 1, seen);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      seen.count += 1;
      yield path;
    }
  }
}

/** Read only the first line of a session file; null when absent/malformed. */
export function readSessionHeader(
  file: string,
): { type?: unknown; id?: unknown; cwd?: unknown } | null {
  try {
    const first = readFileSync(file, 'utf8').split('\n', 1)[0];
    if (!first) return null;
    return JSON.parse(first) as { type?: unknown; id?: unknown; cwd?: unknown };
  } catch {
    return null;
  }
}

/** Find a session file by its header id anywhere under `sessionDir`. */
export function findSessionFileByHeader(sessionDir: string, sessionId: string): string | null {
  if (!existsSync(sessionDir)) return null;
  for (const path of walkSessionFiles(sessionDir)) {
    const header = readSessionHeader(path);
    if (header?.type === 'session' && header.id === sessionId) return path;
  }
  return null;
}

export interface DiscoveredSessionRow {
  readonly id: string;
  readonly title: string;
  readonly status: 'idle';
  readonly messageCount: number;
  /** Stored cwd from the session header, when Pi recorded one. */
  readonly cwd?: string;
}

/** Scan every nested .jsonl under `sessionDir`, sorted by header id. */
export function discoverSessionRows(sessionDir: string): DiscoveredSessionRow[] {
  if (!existsSync(sessionDir)) return [];
  const rows: DiscoveredSessionRow[] = [];
  for (const file of walkSessionFiles(sessionDir)) {
    let id =
      file
        .split('/')
        .pop()
        ?.replace(/\.jsonl$/, '') ?? 'unknown';
    let cwd: string | undefined;
    let messageCount = 0;
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      try {
        const parsed = JSON.parse(line) as {
          type?: string;
          id?: string;
          cwd?: string;
        };
        if (parsed.type === 'session') {
          if (typeof parsed.id === 'string') id = parsed.id;
          if (typeof parsed.cwd === 'string') cwd = parsed.cwd;
        }
        if (parsed.type === 'message') messageCount += 1;
      } catch {
        // Preserve history as-is; malformed lines are not matches.
      }
    }
    rows.push(
      cwd === undefined
        ? { id, title: id, status: 'idle', messageCount }
        : { id, title: id, status: 'idle', messageCount, cwd },
    );
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}
