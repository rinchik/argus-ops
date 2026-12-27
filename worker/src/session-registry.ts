import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findSessionFileByHeader, walkSessionFiles } from './session-discovery.js';

/**
 * Worker session registry (task 04.2). Operates on real Pi
 * session files: stable IDs come from each file's session
 * header (never from mtime or filename guessing alone).
 * Locks are explicit owner tokens held only during an active
 * turn; idle exit releases the lock and preserves history.
 */
export interface SessionSummary {
  readonly id: string;
  readonly file: string;
  readonly messageCount: number;
  readonly lockedBy: string | null;
}

export class SessionConflictError extends Error {
  constructor(sessionId: string) {
    super(`session ${sessionId} is already locked by another owner`);
    this.name = 'SessionConflictError';
  }
}

export class SessionNotFoundError extends Error {
  constructor(sessionId: string) {
    super(`unknown session ${sessionId}`);
    this.name = 'SessionNotFoundError';
  }
}

export class SessionRegistry {
  private readonly locks = new Map<string, string>();

  constructor(private readonly sessionDir: string) {}

  list(): SessionSummary[] {
    if (!existsSync(this.sessionDir)) return [];
    return [...walkSessionFiles(this.sessionDir)]
      .map((file) => this.summarize(file))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  create(): SessionSummary {
    const id = randomUUID();
    const file = join(this.sessionDir, `${id}.jsonl`);
    writeFileSync(
      file,
      JSON.stringify({ type: 'session', version: 3, id, timestamp: new Date().toISOString() }) +
        '\n',
    );
    return { id, file, messageCount: 0, lockedBy: null };
  }

  resume(sessionId: string): SessionSummary {
    const file = this.pathFor(sessionId);
    if (!existsSync(file)) throw new SessionNotFoundError(sessionId);
    return this.summarize(file);
  }

  fork(sessionId: string): SessionSummary {
    const source = this.pathFor(sessionId);
    if (!existsSync(source)) throw new SessionNotFoundError(sessionId);
    const newId = randomUUID();
    const target = join(this.sessionDir, `${newId}.jsonl`);
    const lines = readFileSync(source, 'utf8').split('\n');
    const header = lines[0] ? (JSON.parse(lines[0]) as Record<string, unknown>) : {};
    header.id = newId;
    lines[0] = JSON.stringify(header);
    writeFileSync(target, lines.join('\n'));
    return this.summarize(target);
  }

  acquire(sessionId: string, owner: string): void {
    const existing = this.locks.get(sessionId);
    if (existing && existing !== owner) throw new SessionConflictError(sessionId);
    this.locks.set(sessionId, owner);
  }

  release(sessionId: string, owner: string): void {
    if (this.locks.get(sessionId) === owner) this.locks.delete(sessionId);
  }

  private pathFor(sessionId: string): string {
    // Prefer an exact filename match, then a recursive header-id scan
    // (09.1a1: Pi 1.12 nests session files under default subdirs).
    const direct = join(this.sessionDir, `${sessionId}.jsonl`);
    if (existsSync(direct)) return direct;
    const found = findSessionFileByHeader(this.sessionDir, sessionId);
    return found ?? direct;
  }

  private summarize(file: string): SessionSummary {
    const content = readFileSync(file, 'utf8');
    const lines = content.split('\n').filter(Boolean);
    let id =
      file
        .split('/')
        .pop()
        ?.replace(/\.jsonl$/, '') ?? 'unknown';
    let messageCount = 0;
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as { type?: string; id?: string };
        if (parsed.type === 'session' && typeof parsed.id === 'string') id = parsed.id;
        if (parsed.type === 'message') messageCount += 1;
      } catch {
        // Skip malformed lines; history is preserved as-is.
      }
    }
    return { id, file, messageCount, lockedBy: this.locks.get(id) ?? null };
  }
}
