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
