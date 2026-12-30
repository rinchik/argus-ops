import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
} from 'node:fs';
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

export const MAX_SESSION_HEADER_BYTES = 64 * 1024;

/** Read only the first line of a session file (bounded to 64 KiB);
 *  null when absent/malformed. Symlinked files are never read. */
export function readSessionHeader(
  file: string,
): { type?: unknown; id?: unknown; cwd?: unknown } | null {
  try {
    if (lstatSync(file).isSymbolicLink()) return null;
    const fd = openSync(file, 'r');
    try {
      const buffer = Buffer.alloc(MAX_SESSION_HEADER_BYTES);
      const bytes = readSync(fd, buffer, 0, buffer.length, 0);
      const first = buffer.toString('utf8', 0, bytes).split('\n', 1)[0];
      if (!first) return null;
      return JSON.parse(first) as { type?: unknown; id?: unknown; cwd?: unknown };
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

/** Resolve a session id to a file, validating the header id on
 *  direct hits and rejecting symlinks (09.1a4.2). A filename
 *  match whose header id differs is a mismatch, not a hit. */
export function resolveSessionFile(sessionDir: string, sessionId: string): string | null {
  const direct = join(sessionDir, `${sessionId}.jsonl`);
  try {
    if (!lstatSync(direct).isSymbolicLink() && existsSync(direct)) {
      const header = readSessionHeader(direct);
      if (header?.type === 'session' && header.id === sessionId) return direct;
      return null;
    }
  } catch {
    // Missing direct file: fall through to the recursive scan.
  }
  return findSessionFileByHeader(sessionDir, sessionId);
}

/** Archive a session file by renaming it to a non-.jsonl
 *  name in the same (writable) directory. Discovery and
 *  header lookups only see .jsonl, so the archived file
 *  disappears from the catalog but is preserved and
 *  restorable. Returns the archived file name, or null
 *  when no such session file exists. */
export function archiveSessionFile(sessionDir: string, sessionId: string): string | null {
  const file = resolveSessionFile(sessionDir, sessionId);
  if (!file) return null;
  const archived = `${file}.archived-${Date.now()}`;
  renameSync(file, archived);
  return archived.split('/').pop() ?? archived;
}

/** Walk every regular file (not only .jsonl) under the session
 *  root, bounded like walkSessionFiles. Used only to detect
 *  archived (renamed) session files. */
export function* walkAllSessionFiles(
  dir: string,
  depth = 0,
  seen = { count: 0 },
): Generator<string> {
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
      yield* walkAllSessionFiles(path, depth + 1, seen);
    } else if (entry.isFile()) {
      seen.count += 1;
      yield path;
    }
  }
}

const ARCHIVED_SESSION_NAME = /^(.+)\.jsonl\.archived-\d+$/u;

/** Whether an archived (renamed, preserved) file exists for
 *  this session id anywhere under the root. Distinguishes a
 *  confirmed archive from a merely missing live file. */
export function hasArchivedSessionFile(sessionDir: string, sessionId: string): boolean {
  if (!existsSync(sessionDir)) return false;
  for (const path of walkAllSessionFiles(sessionDir)) {
    if ((path.split('/').pop() ?? '').match(ARCHIVED_SESSION_NAME)?.[1] === sessionId) return true;
  }
  return false;
}

/** All session ids with a preserved archived file under the root. */
export function discoverArchivedSessionIds(sessionDir: string): string[] {
  if (!existsSync(sessionDir)) return [];
  const ids = new Set<string>();
  for (const path of walkAllSessionFiles(sessionDir)) {
    const match = (path.split('/').pop() ?? '').match(ARCHIVED_SESSION_NAME);
    if (match?.[1]) ids.add(match[1]);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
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
  /** Last entry timestamp, when recorded. */
  readonly updatedAt?: string;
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
    let name: string | undefined;
    let firstUserText: string | undefined;
    let updatedAt: string | undefined;
    let messageCount = 0;
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      try {
        const parsed = JSON.parse(line) as {
          type?: string;
          id?: string;
          cwd?: string;
          name?: unknown;
          timestamp?: unknown;
          role?: unknown;
          content?: unknown;
          message?: { role?: unknown; content?: unknown };
        };
        if (typeof parsed.timestamp === 'string') updatedAt = parsed.timestamp;
        if (parsed.type === 'session') {
          if (typeof parsed.id === 'string') id = parsed.id;
          if (typeof parsed.cwd === 'string') cwd = parsed.cwd;
        }
        if (parsed.type === 'session_name' && typeof parsed.name === 'string' && parsed.name) {
          name = parsed.name;
        }
        if (parsed.type === 'message') {
          messageCount += 1;
          if (!firstUserText && (parsed.message?.role === 'user' || parsed.role === 'user')) {
            const content = parsed.message?.content ?? parsed.content;
            if (typeof content === 'string' && content.trim()) firstUserText = content.trim();
            else if (Array.isArray(content)) {
              for (const block of content) {
                if (
                  typeof block === 'object' &&
                  block !== null &&
                  (block as { text?: unknown }).text
                ) {
                  firstUserText = String((block as { text: unknown }).text).trim();
                  break;
                }
              }
            }
          }
        }
      } catch {
        // Preserve history as-is; malformed lines are not matches.
      }
    }
    const title = name ?? (firstUserText ? firstUserText.slice(0, 80) : id);
    rows.push({
      id,
      title,
      status: 'idle',
      messageCount,
      ...(cwd !== undefined ? { cwd } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    });
  }
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}
