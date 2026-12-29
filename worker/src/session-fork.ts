/**
 * Worker-side session fork (09.0c3). Copies a session file
 * inside the worker's authoritative session directory and
 * rewrites only the session header id, so the fork shares
 * the full history without the control plane ever touching
 * session files. The source must be a real file under the
 * configured session directory.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { findSessionFileByHeader } from './session-discovery.js';

const findSessionFile = findSessionFileByHeader;
export { findSessionFileByHeader as findSessionFile };

export function forkSessionFile(
  sessionDir: string,
  sourceId: string,
): { sessionId: string; sessionPath: string } {
  return forkSessionFileAt(sessionDir, sourceId, undefined, false);
}

/** Branch-aware fork: copies the header plus the ancestor path
 *  ending at `upToId` (inclusive when `includeEntry`, otherwise
 *  up to the entry's parent). Abandoned sibling branches are
 *  left untouched in the source file. */
export function forkSessionFileAt(
  sessionDir: string,
  sourceId: string,
  entryId?: string,
  includeEntry = false,
): { sessionId: string; sessionPath: string } {
  const source = findSessionFile(sessionDir, sourceId);
  if (!source) throw new Error(`session ${sourceId} not found`);
  const lines = readFileSync(source, 'utf8').split('\n').filter(Boolean);
  const header = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
  const rawEntries = lines.slice(1).map((line) => {
    try {
      return JSON.parse(line) as Record<string, unknown>;
    } catch {
      return null;
    }
  });
  let kept = rawEntries;
  if (entryId) {
    const byId = new Map<string, Record<string, unknown>>();
    for (const entry of rawEntries) {
      if (entry && typeof entry['id'] === 'string') byId.set(entry['id'], entry);
    }
    const target = byId.get(entryId);
    if (!target) throw new Error(`entry ${entryId} not found in session ${sourceId}`);
    const stopId: string | null | undefined = includeEntry
      ? entryId
      : typeof target['parentId'] === 'string'
        ? target['parentId']
        : null;
    const path: Record<string, unknown>[] = [];
    let cursor: string | null | undefined = stopId;
    while (typeof cursor === 'string') {
      const entry = byId.get(cursor);
      if (!entry) break;
      path.unshift(entry);
      cursor = typeof entry['parentId'] === 'string' ? entry['parentId'] : null;
    }
    kept = path;
  }
  const forkId = randomUUID();
  const destination = join(sessionDir, `${forkId}.jsonl`);
  if (existsSync(destination)) throw new Error('fork destination already exists');
  header['id'] = forkId;
  header['parentSession'] = sourceId;
  const out = [JSON.stringify(header), ...kept.map((entry) => JSON.stringify(entry))];
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(destination, out.join('\n') + '\n', { mode: 0o600 });
  return { sessionId: forkId, sessionPath: destination };
}
