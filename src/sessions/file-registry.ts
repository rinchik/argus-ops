import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TaskError } from '../core/errors.js';

/**
 * Control-plane file session coordination (task 04.2). Mirrors the
 * worker registry's file semantics but adds the one-active-turn
 * rule. Locks are explicit owner tokens in memory — never
 * mtime-based claims — and idle exit releases the lock while
 * preserving the session file.
 */
export interface SessionSummary {
  readonly id: string;
  readonly file: string;
  readonly messageCount: number;
  readonly activeTurnOwner: string | null;
}

export class FileSessionManager {
  private readonly activeTurns = new Map<string, string>();

  constructor(private readonly sessionDir: string) {}

  list(): SessionSummary[] {
    if (!existsSync(this.sessionDir)) return [];
    return readdirSync(this.sessionDir)
      .filter((name) => name.endsWith('.jsonl'))
      .map((name) => this.summarize(join(this.sessionDir, name)))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  create(): SessionSummary {
    mkdirSync(this.sessionDir, { recursive: true });
    const id = randomUUID();
    const file = join(this.sessionDir, `${id}.jsonl`);
    writeFileSync(
      file,
      JSON.stringify({ type: 'session', version: 3, id, timestamp: new Date().toISOString() }) +
        '\n',
    );
    return { id, file, messageCount: 0, activeTurnOwner: null };
  }

  beginTurn(sessionId: string, owner: string): void {
    if (!this.list().some((session) => session.id === sessionId)) {
      throw new TaskError('session_not_found', `unknown session ${sessionId}`);
    }
    const existing = this.activeTurns.get(sessionId);
    if (existing && existing !== owner) {
      throw new TaskError(
        'session_turn_conflict',
        `session ${sessionId} already has an active turn`,
      );
    }
    this.activeTurns.set(sessionId, owner);
  }

  endTurn(sessionId: string, owner: string): void {
    if (this.activeTurns.get(sessionId) === owner) this.activeTurns.delete(sessionId);
  }

  private summarize(file: string): SessionSummary {
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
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
        // Preserve history as-is.
      }
    }
    return { id, file, messageCount, activeTurnOwner: this.activeTurns.get(id) ?? null };
  }
}
