/**
 * Worker-side session fork (09.0c3). Copies a session file
 * inside the worker's authoritative session directory and
 * rewrites only the session header id, so the fork shares
 * the full history without the control plane ever touching
 * session files. The source must be a real file under the
 * configured session directory.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) yield path;
  }
}

export function findSessionFile(sessionDir: string, sessionId: string): string | null {
  if (!existsSync(sessionDir)) return null;
  for (const path of walk(sessionDir)) {
    try {
      const first = readFileSync(path, 'utf8').split('\n', 1)[0];
      const parsed = JSON.parse(first ?? '{}') as { type?: unknown; id?: unknown };
      if (parsed.type === 'session' && parsed.id === sessionId) return path;
    } catch {
      // Unparseable header: not a match.
    }
  }
  return null;
}

export function forkSessionFile(
  sessionDir: string,
  sourceId: string,
): { sessionId: string; sessionPath: string } {
  const source = findSessionFile(sessionDir, sourceId);
  if (!source) throw new Error(`session ${sourceId} not found`);
  const forkId = randomUUID();
  const destination = join(sessionDir, `${forkId}.jsonl`);
  if (existsSync(destination)) throw new Error('fork destination already exists');
  const lines = readFileSync(source, 'utf8').split('\n');
  const header = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
  header['id'] = forkId;
  lines[0] = JSON.stringify(header);
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(destination, lines.join('\n'), { mode: 0o600 });
  return { sessionId: forkId, sessionPath: destination };
}
