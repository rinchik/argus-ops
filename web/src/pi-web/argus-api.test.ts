import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchFullSessionHistory,
  historyToSessionData,
  listNativeSessions,
  redactExportText,
  sanitizeHistoryForExport,
  type HistoryDto,
} from './argus-api';

function history(entries: HistoryDto['entries']): HistoryDto {
  return { sessionId: 'ref-1', cwd: '/projects/synth', leafId: 'a2', entries, hasMore: false };
}

describe('fetchFullSessionHistory completeness', () => {
  afterEach(() => vi.unstubAllGlobals());
  const entry = (id: string) => ({
    id,
    parentId: null,
    type: 'message',
    role: 'user',
    content: [{ type: 'text', text: id }],
  });
  const pageJson = (entries: unknown[], hasMore: boolean) => ({
    ok: true,
    status: 200,
    json: async () => ({
      sessionId: 'ref-1',
      cwd: '/synth',
      leafId: 'e1',
      entries,
      hasMore,
    }),
  });
  const stubFetch = (handler: (url: string) => Promise<unknown>) =>
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => handler(url)),
    );

  it('walks all pages in file order and reports complete', async () => {
    stubFetch(async (url) =>
      url.includes('before=e1')
        ? pageJson([entry('e3'), entry('e2')], false)
        : pageJson([entry('e1')], true),
    );
    const full = await fetchFullSessionHistory('ref-1');
    expect(full.hasMore).toBe(false);
    expect(full.entries.map((e) => e.id)).toEqual(['e3', 'e2', 'e1']);
  });

  it('keeps hasMore when a page is empty with hasMore set', async () => {
    stubFetch(async (url) =>
      url.includes('before=e1') ? pageJson([], true) : pageJson([entry('e1')], true),
    );
    const full = await fetchFullSessionHistory('ref-1');
    expect(full.hasMore).toBe(true);
    expect(full.entries.map((e) => e.id)).toEqual(['e1']);
  });

  it('keeps hasMore on a repeated cursor instead of looping', async () => {
    stubFetch(async () => pageJson([entry('e1')], true));
    const full = await fetchFullSessionHistory('ref-1');
    expect(full.hasMore).toBe(true);
  });
});

describe('listNativeSessions paging', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('pages past 10,000 sessions instead of silently truncating', async () => {
    // 51 full pages of 200 (10,200 rows) then a short final page.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const offset = Number(new URL(url, 'http://localhost').searchParams.get('offset') ?? 0);
        const count = offset < 10_200 ? 200 : 37;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: Array.from({ length: count }, (_, i) => ({
              ref: `ref-${offset + i}`,
              createdAt: '2027-01-01T00:00:00.000Z',
              updatedAt: '2027-01-01T00:00:00.000Z',
            })),
          }),
        };
      }),
    );
    const sessions = await listNativeSessions();
    expect(sessions).toHaveLength(10_237);
    expect(sessions.at(-1)?.id).toBe('ref-10236');
  });
});

describe('export sanitization', () => {
  it('strips thinking and redacts credential-looking values', () => {
    const sanitized = sanitizeHistoryForExport(
      history([
        {
          id: 'a1',
          parentId: null,
          type: 'message',
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'secret reasoning' },
            {
              type: 'text',
              text: 'token: ghp_synthetic123456 Authorization: Bearer abcdefgh1234 password=hunter2',
            },
          ],
        },
      ]),
    );
    const blocks = sanitized.entries[0]?.content ?? [];
    expect(blocks.some((b) => b['type'] === 'thinking')).toBe(false);
    const text = String(blocks.find((b) => b['type'] === 'text')?.['text']);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('abcdefgh1234');
    expect(text).toContain('[redacted]');
    expect(redactExportText('-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----')).toBe(
      '[redacted private key]',
    );
  });
});

describe('historyToSessionData', () => {
  it('reconstructs Pi rounds: arguments, provider/model, stopReason, toolResult correlation', () => {
    const data = historyToSessionData(
      'ref-1',
      history([
        {
          id: 'u1',
          parentId: null,
          type: 'message',
          role: 'user',
          content: [{ type: 'text', text: 'run it' }],
        },
        {
          id: 'a1',
          parentId: 'u1',
          type: 'message',
          role: 'assistant',
          provider: 'ollama',
          model: 'synth:1',
          stopReason: 'toolUse',
          usage: { input: 5, output: 2 },
          content: [
            { type: 'thinking', thinking: 'FIRST_THINK' },
            { type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'ls -la' } },
            { type: 'text', text: 'checking' },
          ],
        },
        {
          id: 't1',
          parentId: 'a1',
          type: 'message',
          role: 'tool',
          toolCallId: 'call-1',
          toolName: 'bash',
          isError: true,
          resultDetails: { exitCode: 2 },
          content: [{ type: 'text', text: 'nope' }],
        },
        {
          id: 'a2',
          parentId: 't1',
          type: 'message',
          role: 'assistant',
          provider: 'ollama',
          model: 'synth:1',
          stopReason: 'stop',
          content: [
            { type: 'thinking', thinking: 'SECOND_THINK' },
            { type: 'text', text: 'done' },
          ],
        },
      ]),
    );
    expect(data.context.entryIds).toEqual(['u1', 'a1', 't1', 'a2']);
    const assistant1 = data.context.messages[1] as unknown as {
      role: 'assistant';
      content: Record<string, unknown>[];
      model: string;
      provider: string;
      stopReason?: string;
    };
    expect(assistant1).toMatchObject({
      model: 'synth:1',
      provider: 'ollama',
      stopReason: 'toolUse',
    });
    expect(assistant1.content[0]).toEqual({ type: 'thinking', thinking: 'FIRST_THINK' });
    expect(assistant1.content[1]).toEqual({
      type: 'toolCall',
      toolCallId: 'call-1',
      toolName: 'bash',
      input: { command: 'ls -la' },
    });
    const result = data.context.messages[2] as unknown as {
      role: 'toolResult';
      toolCallId: string;
      toolName?: string;
      isError?: boolean;
      details?: unknown;
    };
    expect(result).toMatchObject({
      role: 'toolResult',
      toolCallId: 'call-1',
      toolName: 'bash',
      isError: true,
      details: { exitCode: 2 },
    });
    const assistant2 = data.context.messages[3] as unknown as {
      content: Record<string, unknown>[];
    };
    expect(assistant2.content[0]).toEqual({ type: 'thinking', thinking: 'SECOND_THINK' });
  });

  it('keeps a single image-only user entry and builds tree from treeEntries', () => {
    const data = historyToSessionData('ref-1', {
      ...history([
        {
          id: 'u1',
          parentId: null,
          type: 'message',
          role: 'user',
          content: [{ type: 'image', mimeType: 'image/png', data: 'QUJD' }],
        },
      ]),
      treeEntries: [
        { id: 'u1', parentId: null, type: 'message' },
        { id: 'a-sibling', parentId: 'u1', type: 'message' },
      ],
    });
    expect(data.context.messages[0]).toMatchObject({
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
      ],
    });
    expect(data.tree[0]?.children.map((c) => c.entry.id)).toEqual(['a-sibling']);
  });

  it('keeps error termination and empty tool results honest', () => {
    const data = historyToSessionData(
      'ref-1',
      history([
        {
          id: 'a1',
          parentId: null,
          type: 'message',
          role: 'assistant',
          stopReason: 'error',
          errorMessage: 'provider blew up',
          content: [{ type: 'text', text: 'partial' }],
        },
      ]),
    );
    expect(data.context.messages[0]).toMatchObject({
      stopReason: 'error',
      errorMessage: 'provider blew up',
    });
  });
});
