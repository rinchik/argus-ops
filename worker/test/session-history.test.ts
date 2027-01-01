import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSessionHistory } from '../src/session-history.js';
import {
  archiveSessionFile,
  discoverArchivedSessionIds,
  discoverSessionRows,
  hasArchivedSessionFile,
} from '../src/session-discovery.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function seed(): void {
  dir = mkdtempSync(join(tmpdir(), 'argus-history-'));
  const nested = join(dir, '2026-12-28');
  mkdirSync(nested, { recursive: true });
  writeFileSync(
    join(nested, 's1.jsonl'),
    [
      JSON.stringify({
        type: 'session',
        version: 3,
        id: 's1',
        cwd: '/projects/synth',
        timestamp: '2026-12-28T10:00:00.000Z',
      }),
      JSON.stringify({
        type: 'message',
        id: 'e1',
        parentId: null,
        timestamp: '2026-12-28T10:01:00.000Z',
        message: { role: 'user', content: [{ type: 'text', text: 'hello pi' }] },
      }),
      JSON.stringify({
        type: 'message',
        id: 'e2',
        parentId: 'e1',
        timestamp: '2026-12-28T10:02:00.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hi back' }] },
      }),
      JSON.stringify({ type: 'session_name', id: 'e3', parentId: 'e2', name: 'Synth chat' }),
    ].join('\n') + '\n',
  );
}

describe('session archive (P.4e)', () => {
  it('renames the file out of discovery while preserving bytes', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-archive-'));
    writeFileSync(
      join(dir, 'a1.jsonl'),
      JSON.stringify({ type: 'session', version: 3, id: 'a1', cwd: '/projects/synth' }) + '\n',
    );
    expect(discoverSessionRows(dir).map((r) => r.id)).toContain('a1');
    const name = archiveSessionFile(dir, 'a1');
    expect(name).toMatch(/^a1\.jsonl\.archived-/);
    expect(discoverSessionRows(dir).map((r) => r.id)).not.toContain('a1');
    expect(readFileSync(join(dir, name!), 'utf8')).toContain('"id":"a1"');
    expect(archiveSessionFile(dir, 'a1')).toBeNull();
    expect(archiveSessionFile(dir, 'missing')).toBeNull();
    expect(hasArchivedSessionFile(dir, 'a1')).toBe(true);
    expect(hasArchivedSessionFile(dir, 'missing')).toBe(false);
    expect(discoverArchivedSessionIds(dir)).toEqual(['a1']);
  });

  it('detects archived files in nested directories', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-archive-nested-'));
    const nested = join(dir, '2026-12-28');
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      join(nested, 'n1.jsonl'),
      JSON.stringify({ type: 'session', version: 3, id: 'n1' }) + '\n',
    );
    expect(archiveSessionFile(dir, 'n1')).toMatch(/^n1\.jsonl\.archived-/);
    expect(hasArchivedSessionFile(dir, 'n1')).toBe(true);
    expect(discoverArchivedSessionIds(dir)).toEqual(['n1']);
  });
  it('projects Pi-format assistant rounds: arguments, provider/model, stopReason, toolResult ids', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-history-pi-format-'));
    writeFileSync(
      join(dir, 'p1.jsonl'),
      [
        JSON.stringify({ type: 'session', version: 3, id: 'p1', cwd: '/projects/synth' }),
        JSON.stringify({
          type: 'message',
          id: 'u1',
          parentId: null,
          message: { role: 'user', content: [{ type: 'text', text: 'run it' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'a1',
          parentId: 'u1',
          message: {
            role: 'assistant',
            provider: 'ollama',
            model: 'synth:1',
            stopReason: 'toolUse',
            content: [
              { type: 'thinking', thinking: 'FIRST_THINK' },
              { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls -la' } },
              { type: 'text', text: 'checking' },
            ],
            usage: { input: 5, output: 2 },
          },
        }),
        JSON.stringify({
          type: 'message',
          id: 't1',
          parentId: 'a1',
          message: {
            role: 'toolResult',
            toolCallId: 'call-1',
            toolName: 'bash',
            isError: true,
            details: { exitCode: 2 },
            content: [{ type: 'text', text: 'nope' }],
          },
        }),
        JSON.stringify({
          type: 'message',
          id: 'a2',
          parentId: 't1',
          message: {
            role: 'assistant',
            provider: 'ollama',
            model: 'synth:1',
            stopReason: 'stop',
            content: [
              { type: 'thinking', thinking: 'SECOND_THINK' },
              { type: 'text', text: 'done' },
            ],
          },
        }),
      ].join('\n') + '\n',
    );
    const history = readSessionHistory(dir, 'p1');
    const byId = new Map(history?.entries.map((e) => [e.id, e]));
    expect(byId.get('a1')).toMatchObject({
      provider: 'ollama',
      model: 'synth:1',
      stopReason: 'toolUse',
    });
    expect(byId.get('a1')?.content?.[1]).toMatchObject({
      type: 'toolCall',
      id: 'call-1',
      arguments: { command: 'ls -la' },
    });
    expect(byId.get('t1')).toMatchObject({
      role: 'tool',
      toolCallId: 'call-1',
      toolName: 'bash',
      isError: true,
      resultDetails: { exitCode: 2 },
    });
    expect(byId.get('a2')?.content?.map((b) => b['type'])).toEqual(['thinking', 'text']);
    // Branch view on a1 excludes the sibling round a2.
    expect(readSessionHistory(dir, 'p1', { leafId: 'a1' })?.entries.map((e) => e.id)).toEqual([
      'u1',
      'a1',
    ]);
  });
});

describe('session history projection (UI.2a)', () => {
  it('projects toolResult, model/thinking changes, usage and metadata entry types', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-history-meta-'));
    writeFileSync(
      join(dir, 'm1.jsonl'),
      [
        JSON.stringify({ type: 'session', version: 3, id: 'm1', cwd: '/projects/synth' }),
        JSON.stringify({
          type: 'message',
          id: 'e1',
          parentId: null,
          message: { role: 'assistant', content: [], usage: { input: 10, output: 5 } },
        }),
        JSON.stringify({
          type: 'message',
          id: 'e2',
          parentId: 'e1',
          message: {
            role: 'toolResult',
            toolName: 'bash',
            content: [{ type: 'text', text: 'ok' }],
          },
        }),
        JSON.stringify({
          type: 'model_change',
          id: 'e3',
          parentId: 'e2',
          provider: 'ollama',
          modelId: 'synth-1',
        }),
        JSON.stringify({
          type: 'thinking_level_change',
          id: 'e4',
          parentId: 'e3',
          thinkingLevel: 'high',
        }),
        JSON.stringify({
          type: 'label',
          id: 'e5',
          parentId: 'e4',
          label: 'checkpoint',
          targetId: 'e1',
        }),
        JSON.stringify({ type: 'session_info', id: 'e6', parentId: 'e5', name: 'Named session' }),
        JSON.stringify({
          type: 'branch_summary',
          id: 'e7',
          parentId: 'e6',
          summary: 'branch note',
        }),
        JSON.stringify({
          type: 'custom_message',
          id: 'e8',
          parentId: 'e7',
          text: 'custom note',
          name: 'note',
        }),
        JSON.stringify({ type: 'usage', id: 'e9', parentId: 'e8', usage: { total: 99 } }),
      ].join('\n') + '\n',
    );
    const history = readSessionHistory(dir, 'm1');
    const byId = new Map(history?.entries.map((e) => [e.id, e]));
    expect(byId.get('e1')).toMatchObject({ usage: { input: 10, output: 5 } });
    expect(byId.get('e2')).toMatchObject({ role: 'tool' });
    expect(byId.get('e3')).toMatchObject({ provider: 'ollama', modelId: 'synth-1' });
    expect(byId.get('e4')).toMatchObject({ level: 'high' });
    expect(byId.get('e5')).toMatchObject({ details: 'checkpoint', name: 'e1' });
    expect(byId.get('e6')).toMatchObject({ name: 'Named session' });
    expect(byId.get('e7')).toMatchObject({ details: 'branch note' });
    expect(byId.get('e8')).toMatchObject({ details: 'custom note', name: 'note' });
    expect(byId.get('e9')).toMatchObject({ usage: { total: 99 } });
  });

  it('returns stable entries, leaf and real name; paginates with before', () => {
    seed();
    const history = readSessionHistory(dir, 's1');
    expect(history).toMatchObject({
      sessionId: 's1',
      cwd: '/projects/synth',
      leafId: 'e3',
      hasMore: false,
    });
    expect(history?.entries.map((e) => e.id)).toEqual(['e1', 'e2', 'e3']);
    expect(history?.entries[1]).toMatchObject({ parentId: 'e1', role: 'assistant' });
    expect(readSessionHistory(dir, 's1', { before: 'e2' })?.entries.map((e) => e.id)).toEqual([
      'e1',
    ]);
    expect(readSessionHistory(dir, 'missing')).toBeNull();
    expect(discoverSessionRows(dir)[0]).toMatchObject({
      id: 's1',
      title: 'Synth chat',
      updatedAt: '2026-12-28T10:02:00.000Z',
    });
  });

  it('pages within the selected branch when leafId and before are combined', () => {
    seed();
    writeFileSync(
      join(dir, '2026-12-28', 's1.jsonl'),
      [
        JSON.stringify({ type: 'session', version: 3, id: 's1', cwd: '/projects/synth' }),
        JSON.stringify({
          type: 'message',
          id: 'e1',
          parentId: null,
          message: { role: 'user', content: [{ type: 'text', text: 'root' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'e2',
          parentId: 'e1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'branch a' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'e3',
          parentId: 'e1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'branch b' }] },
        }),
      ].join('\n') + '\n',
    );
    // Leaf e2's branch is e1 -> e2; paging before e2 stays on it.
    expect(readSessionHistory(dir, 's1', { leafId: 'e2' })?.entries.map((e) => e.id)).toEqual([
      'e1',
      'e2',
    ]);
    expect(
      readSessionHistory(dir, 's1', { leafId: 'e2', before: 'e2' })?.entries.map((e) => e.id),
    ).toEqual(['e1']);
  });

  it('defaults to the selected ancestry, keeps full tree, and bounds text across blocks', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-history-siblings-'));
    writeFileSync(
      join(dir, 'b1.jsonl'),
      [
        JSON.stringify({ type: 'session', version: 3, id: 'b1', cwd: '/projects/synth' }),
        JSON.stringify({
          type: 'message',
          id: 'u1',
          parentId: null,
          message: { role: 'user', content: [{ type: 'text', text: 'question' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'a-old',
          parentId: 'u1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'stale sibling' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'a-new',
          parentId: 'u1',
          message: { role: 'assistant', content: [{ type: 'text', text: 'selected answer' }] },
        }),
        JSON.stringify({
          type: 'message',
          id: 'big',
          parentId: 'a-new',
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: 'x'.repeat(20_000) },
              { type: 'text', text: 'y'.repeat(25_000) },
            ],
          },
        }),
      ].join('\n') + '\n',
    );
    const history = readSessionHistory(dir, 'b1');
    // Default leaf is the last entry; only its ancestry shows.
    expect(history?.leafId).toBe('big');
    expect(history?.entries.map((e) => e.id)).toEqual(['u1', 'a-new', 'big']);
    // Full navigation tree still lists the stale sibling.
    expect(history?.treeEntries.map((e) => e.id)).toEqual(['u1', 'a-old', 'a-new', 'big']);
    // Second block is truncated by the shared budget, not kept whole.
    const big = history?.entries.find((e) => e.id === 'big');
    expect(big?.content?.[0]?.['text']).toHaveLength(20_000);
    expect(big?.content?.[1]?.['text']).toHaveLength(0);
    // Explicit leaf still selects the other branch.
    expect(readSessionHistory(dir, 'b1', { leafId: 'a-old' })?.entries.map((e) => e.id)).toEqual([
      'u1',
      'a-old',
    ]);
  });

  it('drops oversized image payloads instead of slicing base64', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-history-'));
    const nested = join(dir, '2026-12-28');
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      join(nested, 'big.jsonl'),
      [
        JSON.stringify({ type: 'session', version: 3, id: 'big', cwd: '/projects/synth' }),
        JSON.stringify({
          type: 'message',
          id: 'u1',
          parentId: null,
          message: {
            role: 'user',
            content: [
              { type: 'text', text: 'look' },
              { type: 'image', mimeType: 'image/png', data: 'A'.repeat(262_145) },
              { type: 'image', mimeType: 'image/png', data: 'QUJD' },
            ],
          },
        }),
      ].join('\n') + '\n',
    );
    const history = readSessionHistory(dir, 'big');
    const content = history?.entries[0]?.content ?? [];
    expect(content[1]).toMatchObject({ type: 'image', truncated: true });
    expect(content[1]).not.toHaveProperty('data');
    expect(content[2]).toMatchObject({ type: 'image', data: 'QUJD' });
  });

  it('preserves tool results, model/thinking changes, usage and compaction (P.4e)', () => {
    seed();
    writeFileSync(
      join(dir, '2026-12-28', 's1.jsonl'),
      [
        JSON.stringify({ type: 'session', version: 3, id: 's1', cwd: '/projects/synth' }),
        JSON.stringify({
          type: 'model_change',
          id: 'm1',
          parentId: null,
          provider: 'ollama',
          modelId: 'alpha:1',
        }),
        JSON.stringify({ type: 'thinking_level_change', id: 'm2', parentId: 'm1', level: 'high' }),
        JSON.stringify({
          type: 'message',
          id: 'm3',
          parentId: 'm2',
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: 'ran a tool' }],
            usage: { input: 12, output: 3, total: 15 },
          },
        }),
        JSON.stringify({
          type: 'message',
          id: 'm4',
          parentId: 'm3',
          message: { role: 'toolResult', name: 'bash', content: [{ type: 'text', text: 'ok' }] },
        }),
        JSON.stringify({
          type: 'compaction',
          id: 'm5',
          parentId: 'm4',
          summary: 'compacted context',
        }),
      ].join('\n') + '\n',
    );
    const history = readSessionHistory(dir, 's1');
    expect(history?.entries.find((e) => e.id === 'm1')).toMatchObject({
      provider: 'ollama',
      modelId: 'alpha:1',
    });
    expect(history?.entries.find((e) => e.id === 'm2')).toMatchObject({ level: 'high' });
    expect(history?.entries.find((e) => e.id === 'm3')?.usage).toEqual({
      input: 12,
      output: 3,
      total: 15,
    });
    expect(history?.entries.find((e) => e.id === 'm4')).toMatchObject({
      role: 'tool',
      name: 'bash',
    });
    expect(history?.entries.find((e) => e.id === 'm5')?.details).toBe('compacted context');
  });
});
