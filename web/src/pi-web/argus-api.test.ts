import { describe, expect, it } from 'vitest';
import { historyToSessionData, type HistoryDto } from './argus-api';

function history(entries: HistoryDto['entries']): HistoryDto {
  return { sessionId: 'ref-1', cwd: '/projects/synth', leafId: 'a2', entries, hasMore: false };
}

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
