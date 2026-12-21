import { describe, expect, it } from 'vitest';
import {
  IngestService,
  type RecordMessageInput,
  type TaskOperations,
} from '../src/ingest/service.js';
import { createLogger } from '../src/logging/logger.js';
import type { MessageKind } from '../src/db/store.js';

interface FakeOps {
  ops: TaskOperations;
  recorded: RecordMessageInput[];
  submitted: Record<string, unknown>[];
  continued: Record<string, unknown>[];
  cancelled: string[];
  created: Record<string, unknown>[];
  found: { id: string } | null;
}

function makeOps(): FakeOps {
  const fake: FakeOps = {
    recorded: [],
    submitted: [],
    continued: [],
    cancelled: [],
    created: [],
    found: { id: 'conv-1' },
    ops: null as unknown as TaskOperations,
  };
  fake.ops = {
    submit: async (input) => {
      fake.submitted.push({ ...input });
      return { task: null, rejection: null };
    },
    continueTask: async (input, originalTaskId) => {
      fake.continued.push({ ...input, originalTaskId });
      return { task: null, rejection: null };
    },
    cancel: async (taskId) => {
      fake.cancelled.push(taskId);
      return { ok: true, reason: null };
    },
    getTask: () => null,
    listTasksForConversation: () => ({ items: [], total: 0, limit: 10, offset: 0 }),
    createConversation: (input) => {
      fake.created.push({ ...input });
      return { id: 'conv-new' };
    },
    findConversation: () => fake.found,
    getConversation: () => null,
    recordMessage: (input) => {
      fake.recorded.push(input);
    },
  };
  return fake;
}

const baseInput = {
  source: 'web',
  externalChannelId: 'chan-1',
  externalGuildId: null,
  senderId: 'user-1',
  senderDisplayName: 'rinchik',
  externalMessageId: 'web-1',
  sentAt: '2026-12-21T10:00:00.000Z',
  commandPrefix: '!',
};

describe('IngestService (channel-agnostic)', () => {
  it('resolves an existing conversation and submits plain text with sender attribution', async () => {
    const fake = makeOps();
    const service = new IngestService(
      fake.ops,
      createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    );
    const replies: [string, string, MessageKind][] = [];
    await service.handle(
      { ...baseInput, text: 'is the cam server up?' },
      async (id, text, kind) => {
        replies.push([id, text, kind]);
      },
    );
    expect(fake.created).toHaveLength(0);
    expect(fake.submitted).toHaveLength(1);
    expect(fake.submitted[0]).toMatchObject({
      conversationId: 'conv-1',
      source: 'web',
      prompt: 'is the cam server up?',
      senderId: 'user-1',
      externalMessageId: 'web-1',
    });
    expect(fake.recorded).toHaveLength(0);
    expect(replies).toHaveLength(0);
  });

  it('creates a conversation when none exists', async () => {
    const fake = makeOps();
    fake.found = null;
    const service = new IngestService(
      fake.ops,
      createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    );
    await service.handle({ ...baseInput, text: 'hi' }, async () => undefined);
    expect(fake.created).toEqual([{ source: 'web', channelId: 'chan-1', guildId: null }]);
    expect(fake.submitted[0]?.conversationId).toBe('conv-new');
  });

  it('records !status inbound and replies through the adapter sink', async () => {
    const fake = makeOps();
    const service = new IngestService(
      fake.ops,
      createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    );
    const replies: [string, string, MessageKind][] = [];
    const seen: string[] = [];
    await service.handle(
      { ...baseInput, text: '!status' },
      async (id, text, kind) => {
        replies.push([id, text, kind]);
      },
      (id) => {
        seen.push(id);
      },
    );
    expect(seen).toEqual(['conv-1']);
    expect(fake.recorded).toHaveLength(1);
    expect(fake.recorded[0]).toMatchObject({ kind: 'command', direction: 'inbound' });
    expect(replies).toEqual([['conv-1', 'No tasks yet for this conversation.', 'command']]);
  });

  it('records !abort even when the task is not found, and does not cancel', async () => {
    const fake = makeOps();
    const service = new IngestService(
      fake.ops,
      createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    );
    const replies: string[] = [];
    await service.handle({ ...baseInput, text: '!abort missing' }, async (_id, text) => {
      replies.push(text);
    });
    expect(fake.recorded).toHaveLength(1);
    expect(replies[0]).toContain('not found in this conversation');
    expect(fake.cancelled).toHaveLength(0);
  });

  it('uses the per-channel command prefix for help', async () => {
    const fake = makeOps();
    const service = new IngestService(
      fake.ops,
      createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    );
    const replies: string[] = [];
    await service.handle({ ...baseInput, text: '/help', commandPrefix: '/' }, async (_id, text) => {
      replies.push(text);
    });
    expect(replies[0]).toContain('/status');
  });
});

describe('NotifierRegistry', () => {
  it('routes by conversation key and falls back for unknown keys', async () => {
    const { NotifierRegistry } = await import('../src/core/notifier-registry.js');
    const calls: string[] = [];
    const make = (name: string) => ({
      sendAck: async (key: string) => void calls.push(`${name}:ack:${key}`),
      sendProgress: async () => undefined,
      sendResult: async (key: string) => void calls.push(`${name}:result:${key}`),
      sendError: async () => undefined,
    });
    const registry = new NotifierRegistry(make('fallback'));
    const adapter = make('adapter');
    registry.register('conv-1', adapter);
    await registry.sendAck('conv-1', 'hi');
    await registry.sendResult('unknown', 'hi');
    registry.unregisterNotifier(adapter);
    await registry.sendAck('conv-1', 'hi');
    expect(calls).toEqual(['adapter:ack:conv-1', 'fallback:result:unknown', 'fallback:ack:conv-1']);
  });
});
