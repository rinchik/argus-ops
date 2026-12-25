import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Shared Pi memory service (task 05.6, synthetic fixture).
 * Reads and writes the shared memory file directly — there
 * is deliberately no parallel Argus memory database. The
 * real store engine is unproven (00.2/04.9), so this
 * fixture layer is JSONL and live owner parity is recorded
 * for 09.3. Updates are append-only with a revision so a
 * restart re-reads the same records.
 */
export interface MemoryRecord {
  readonly id: string;
  readonly text: string;
  readonly revision: number;
  readonly updatedAt: string;
}

export class MemoryService {
  constructor(private readonly file: string) {}

  private readAll(): MemoryRecord[] {
    if (!existsSync(this.file)) return [];
    const records: MemoryRecord[] = [];
    for (const line of readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line) as MemoryRecord;
        if (parsed.id && typeof parsed.text === 'string') records.push(parsed);
      } catch {
        // Corrupt lines are skipped, never trusted.
      }
    }
    return records;
  }

  list(): MemoryRecord[] {
    const byId = new Map<string, MemoryRecord>();
    for (const record of this.readAll()) byId.set(record.id, record);
    return [...byId.values()];
  }

  search(query: string): MemoryRecord[] {
    const needle = query.toLowerCase();
    return this.list().filter((record) => record.text.toLowerCase().includes(needle));
  }

  recall(id: string): MemoryRecord | null {
    return this.list().find((record) => record.id === id) ?? null;
  }

  update(id: string, text: string): MemoryRecord {
    const existing = this.recall(id);
    const record: MemoryRecord = {
      id,
      text,
      revision: (existing?.revision ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(record)}\n`, { flag: 'a' });
    return record;
  }
}
