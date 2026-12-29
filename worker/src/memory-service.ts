import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Shared Pi memory (pi-memory extension store): plain markdown
 * files under <agentDir>/memory — MEMORY.md, SCRATCHPAD.md and
 * daily/YYYY-MM-DD.md. The browser reads and appends through
 * named worker operations; it never touches the raw store.
 * Updates append in the extension's own entry format so both
 * the CLI and the worker see the same records.
 */
export interface MemoryRecord {
  readonly id: string;
  readonly text: string;
  readonly revision: number;
  readonly updatedAt: string;
}

const MAX_TEXT_CHARS = 4000;

function isWritableId(id: string): boolean {
  return id === 'MEMORY.md' || id === 'SCRATCHPAD.md' || /^daily\/\d{4}-\d{2}-\d{2}\.md$/.test(id);
}

export class MemoryService {
  constructor(private readonly dir: string) {}

  private fileFor(id: string): string {
    if (!isWritableId(id)) throw new Error('invalid memory file id');
    return join(this.dir, id);
  }

  private readIds(): string[] {
    if (!existsSync(this.dir)) return [];
    const ids = ['MEMORY.md', 'SCRATCHPAD.md'].filter((id) => existsSync(join(this.dir, id)));
    const daily = join(this.dir, 'daily');
    if (existsSync(daily)) {
      for (const name of readdirSync(daily)
        .filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n))
        .sort()
        .reverse()) {
        ids.push(`daily/${name}`);
      }
    }
    return ids;
  }

  private toRecord(id: string, excerptChars: number = MAX_TEXT_CHARS): MemoryRecord | null {
    const file = join(this.dir, id);
    if (!existsSync(file)) return null;
    const content = readFileSync(file, 'utf8');
    return {
      id,
      text: content.slice(0, excerptChars),
      revision: content.split('\n').length,
      updatedAt: statSync(file).mtime.toISOString(),
    };
  }

  list(options: { limit?: number; excerptChars?: number } = {}): MemoryRecord[] {
    const limit = options.limit ?? Number.POSITIVE_INFINITY;
    const excerpt = options.excerptChars ?? MAX_TEXT_CHARS;
    return this.readIds()
      .map((id) => this.toRecord(id, excerpt))
      .filter((r): r is MemoryRecord => r !== null)
      .slice(0, limit);
  }

  search(query: string): MemoryRecord[] {
    const needle = query.toLowerCase();
    return this.list().filter((record) => record.text.toLowerCase().includes(needle));
  }

  /** Full record for one authorized id: never excerpted, so
   *  the editor never opens a truncated copy (P.4d). */
  recall(id: string): MemoryRecord | null {
    return isWritableId(id) ? this.toRecord(id, Number.POSITIVE_INFINITY) : null;
  }

  /** Append a new entry to a named memory file. */
  update(id: string, text: string): MemoryRecord {
    const file = this.fileFor(id);
    mkdirSync(join(file, '..'), { recursive: true });
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate(),
    ).padStart(
      2,
      '0',
    )} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const entry = `<!-- ${stamp} [${randomBytes(4).toString('hex')}] -->\n${text.trim()}\n\n`;
    appendFileSync(file, entry, 'utf8');
    const record = this.toRecord(id);
    if (!record) throw new Error('memory write did not persist');
    return record;
  }
}
