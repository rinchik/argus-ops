import { appendFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Durable worker command journal (task 03.5). Every accepted
 * command is appended to disk BEFORE any effect runs, so a
 * restart can distinguish "received, unknown outcome" from
 * "never seen" instead of blindly re-executing.
 */
export interface JournalEntry {
  readonly commandId: string;
  readonly op: string;
  readonly state: 'received' | 'done';
  readonly at: string;
  readonly digest?: string;
}

export class CommandJournal {
  private readonly path: string;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.path = join(dir, 'commands.jsonl');
  }

  recordBeforeEffect(commandId: string, op: string, digest?: string): void {
    appendFileSync(
      this.path,
      JSON.stringify({ commandId, op, state: 'received', at: new Date().toISOString(), digest }) +
        '\n',
    );
  }

  /** Latest entry for a command id (any state), or null when never seen. */
  lookup(commandId: string): JournalEntry | null {
    if (!existsSync(this.path)) return null;
    let found: JournalEntry | null = null;
    for (const line of readFileSync(this.path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line) as JournalEntry;
      if (entry.commandId === commandId) found = entry;
    }
    return found;
  }

  /** True when the command was confirmed done (never for received-only). */
  isDone(commandId: string): boolean {
    if (!existsSync(this.path)) return false;
    for (const line of readFileSync(this.path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line) as JournalEntry;
      if (entry.commandId === commandId && entry.state === 'done') return true;
    }
    return false;
  }

  markDone(commandId: string, digest?: string): void {
    appendFileSync(
      this.path,
      JSON.stringify({ commandId, op: '', state: 'done', at: new Date().toISOString(), digest }) +
        '\n',
    );
  }

  /** Commands received but never marked done — never re-executed silently. */
  pending(): JournalEntry[] {
    if (!existsSync(this.path)) return [];
    const done = new Set<string>();
    const received = new Map<string, JournalEntry>();
    for (const line of readFileSync(this.path, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const entry = JSON.parse(line) as JournalEntry;
      if (entry.state === 'done') done.add(entry.commandId);
      else received.set(entry.commandId, entry);
    }
    return [...received.values()].filter((entry) => !done.has(entry.commandId));
  }
}
