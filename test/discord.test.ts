import { describe, expect, it } from 'vitest';
import { DiscordAdapter, type RecordMessageInput } from '../src/discord/adapter.js';
import { authorizeMessage, type Allowlists } from '../src/discord/authz.js';
import { parseCommand, HELP_TEXT } from '../src/discord/commands.js';
import { chunkMessage, DISCORD_MESSAGE_LIMIT } from '../src/discord/format.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import type { Message } from 'discord.js';

const allowlists: Allowlists = {
  guildIds: ['guild-1'],
  channelIds: ['channel-1'],
  userIds: ['user-1'],
};

describe('discord authorization (fail-closed)', () => {
  const identity = { guildId: 'guild-1', channelId: 'channel-1', authorId: 'user-1', isBot: false };

  it('allows a fully allowlisted message', () => {
    expect(authorizeMessage(identity, allowlists)).toEqual({ allowed: true });
  });

  it('denies by default when every allowlist is empty', () => {
    const empty: Allowlists = { guildIds: [], channelIds: [], userIds: [] };
    const result = authorizeMessage(identity, empty);
    expect(result.allowed).toBe(false);
  });

  it('denies messages from bots regardless of allowlists', () => {
    const result = authorizeMessage({ ...identity, isBot: true }, allowlists);
    expect(result.allowed).toBe(false);
    expect(result.allowed === false && result.reason).toContain('bot');
  });

  it('denies DMs (no guild)', () => {
    expect(authorizeMessage({ ...identity, guildId: null }, allowlists).allowed).toBe(false);
  });

  it('denies when any single dimension is missing', () => {
    expect(authorizeMessage({ ...identity, guildId: 'guild-2' }, allowlists).allowed).toBe(false);
    expect(authorizeMessage({ ...identity, channelId: 'channel-2' }, allowlists).allowed).toBe(
      false,
    );
    expect(authorizeMessage({ ...identity, authorId: 'user-2' }, allowlists).allowed).toBe(false);
  });

  it('supports the explicit per-dimension wildcard', () => {
    const wildcard: Allowlists = {
      guildIds: ['*'],
      channelIds: ['channel-1'],
      userIds: ['user-1'],
    };
    expect(authorizeMessage({ ...identity, guildId: 'any-guild' }, wildcard).allowed).toBe(true);
    expect(authorizeMessage({ ...identity, channelId: 'other' }, wildcard).allowed).toBe(false);
  });
});

describe('discord command parsing', () => {
  it('treats ordinary text as a task message', () => {
    const parsed = parseCommand('check the nginx logs', '!');
    expect(parsed.kind).toBe('message');
    expect(parsed.text).toBe('check the nginx logs');
  });

  it('parses status, help, abort, and continue commands', () => {
    expect(parseCommand('!status', '!').kind).toBe('status');
    expect(parseCommand('!help', '!').kind).toBe('help');
    const abort = parseCommand('!abort abc-123', '!');
    expect(abort.kind).toBe('abort');
    expect(abort.taskId).toBe('abc-123');
    const cont = parseCommand('!continue abc-123 what about the disk?', '!');
    expect(cont.kind).toBe('continue');
    expect(cont.taskId).toBe('abc-123');
    expect(cont.text).toBe('what about the disk?');
  });

  it('is case-insensitive on the command word', () => {
    expect(parseCommand('!STATUS', '!').kind).toBe('status');
    expect(parseCommand('!Continue id-1 text', '!').kind).toBe('continue');
  });

  it('honors a custom prefix', () => {
    expect(parseCommand('/status', '/').kind).toBe('status');
    expect(parseCommand('!status', '/').kind).toBe('message');
  });

  it('handles bare commands without arguments', () => {
    expect(parseCommand('!abort', '!')).toMatchObject({ kind: 'abort', taskId: null });
    expect(parseCommand('!continue', '!')).toMatchObject({
      kind: 'continue',
      taskId: null,
      text: '',
    });
    expect(parseCommand('!continue id-1', '!')).toMatchObject({
      kind: 'continue',
      taskId: 'id-1',
      text: '',
    });
  });

  it('treats unknown prefixed words as plain messages', () => {
    expect(parseCommand('!frobnicate the server', '!').kind).toBe('message');
  });

  it('documents the commands in help text', () => {
    expect(HELP_TEXT).toContain('!status');
    expect(HELP_TEXT).toContain('!abort');
    expect(HELP_TEXT).toContain('!continue');
  });
});

describe('discord message chunking', () => {
  it('returns short text unchanged', () => {
    expect(chunkMessage('short answer')).toEqual(['short answer']);
  });

  it('splits long text into limit-safe chunks', () => {
    const long = 'word '.repeat(1000).trim();
    const chunks = chunkMessage(long);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(DISCORD_MESSAGE_LIMIT);
    }
    expect(chunks.join(' ').replace(/\(\d+\/\d+\)\s*/g, '')).toBe(long);
  });

  it('prefers paragraph boundaries', () => {
    const para = 'x'.repeat(1500);
    const text = `${para}\n\n${para}\n\n${para}`;
    const chunks = chunkMessage(text);
    expect(chunks.length).toBe(3);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(DISCORD_MESSAGE_LIMIT);
    }
  });

  it('hard-splits a single very long line', () => {
    const chunks = chunkMessage('y'.repeat(5000));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(DISCORD_MESSAGE_LIMIT);
    }
  });

  it('handles text exactly at the limit', () => {
    const exact = 'z'.repeat(DISCORD_MESSAGE_LIMIT);
    expect(chunkMessage(exact)).toEqual([exact]);
  });
});

// --- interaction recording (Phase 1 / ADR-0018) ----------------------------

interface FakeOps {
  recorded: RecordMessageInput[];
  submitted: Record<string, unknown>[];
  continued: Record<string, unknown>[];
  cancelled: string[];
  sent: string[];
}

function makeAdapter(): { adapter: DiscordAdapter; ops: FakeOps } {
  const ops: FakeOps = { recorded: [], submitted: [], continued: [], cancelled: [], sent: [] };
  const adapter = new DiscordAdapter({
    token: 'test-token',
    allowlists,
    commandPrefix: '!',
    progressEnabled: true,
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    metrics: new MetricsRegistry(),
    ops: {
      submit: async (input) => {
        ops.submitted.push({ ...input });
        return { task: null, rejection: null };
      },
      continueTask: async (input, taskId) => {
        ops.continued.push({ ...input, originalTaskId: taskId });
        return { task: null, rejection: null };
      },
      cancel: async (taskId) => {
        ops.cancelled.push(taskId);
        return { ok: true, reason: null };
      },
      getTask: () => null,
      listTasksForConversation: () => ({ items: [], total: 0, limit: 10, offset: 0 }),
      createConversation: () => ({ id: 'conv-1' }),
      findConversation: () => ({ id: 'conv-1' }),
      getConversation: () => null,
      recordMessage: (input) => {
        ops.recorded.push(input);
      },
    },
  });
  return { adapter, ops };
}

function fakeMessage(content: string, overrides: Record<string, unknown> = {}): Message {
  return {
    id: 'msg-42',
    content,
    createdAt: new Date('2026-12-21T10:00:00.000Z'),
    channelId: 'channel-1',
    guild: { id: 'guild-1' },
    author: { id: 'user-1', bot: false, username: 'rinchik', displayName: 'Rinchik' },
    channel: {
      send: async (text: string) => {
        (fakeMessage as unknown as { sent?: string[] }).sent ??= [];
        (fakeMessage as unknown as { sent: string[] }).sent.push(text);
        return {};
      },
    },
    ...overrides,
  } as unknown as Message;
}

async function handle(adapter: DiscordAdapter, message: Message): Promise<void> {
  await (adapter as unknown as { onMessage(m: Message): Promise<void> }).onMessage(message);
}

describe('discord interaction recording', () => {
  it('records !status inbound and outbound replies', async () => {
    const { adapter, ops } = makeAdapter();
    await handle(adapter, fakeMessage('!status'));
    expect(ops.recorded).toHaveLength(2);
    expect(ops.recorded[0]).toMatchObject({
      conversationId: 'conv-1',
      taskId: null,
      role: 'user',
      content: '!status',
      direction: 'inbound',
      kind: 'command',
      senderId: 'user-1',
      senderDisplayName: 'Rinchik',
      externalMessageId: 'msg-42',
      sentAt: '2026-12-21T10:00:00.000Z',
    });
    expect(ops.recorded[1]).toMatchObject({
      direction: 'outbound',
      kind: 'command',
      content: 'No tasks yet for this conversation.',
    });
    expect(ops.submitted).toHaveLength(0);
  });

  it('records !help inbound and outbound', async () => {
    const { adapter, ops } = makeAdapter();
    await handle(adapter, fakeMessage('!help'));
    expect(ops.recorded.map((r) => r.kind)).toEqual(['command', 'command']);
    expect(ops.recorded[1]?.content).toBe(HELP_TEXT);
  });

  it('records !abort even when the task is not found', async () => {
    const { adapter, ops } = makeAdapter();
    await handle(adapter, fakeMessage('!abort missing-id'));
    expect(ops.recorded).toHaveLength(2);
    expect(ops.recorded[1]?.content).toContain('not found in this conversation');
    expect(ops.cancelled).toHaveLength(0);
  });

  it('passes sender attribution to submit without duplicating the inbound row', async () => {
    const { adapter, ops } = makeAdapter();
    await handle(adapter, fakeMessage('is the cam server up?'));
    expect(ops.recorded).toHaveLength(0);
    expect(ops.submitted).toHaveLength(1);
    expect(ops.submitted[0]).toMatchObject({
      prompt: 'is the cam server up?',
      senderId: 'user-1',
      senderDisplayName: 'Rinchik',
      externalMessageId: 'msg-42',
      sentAt: '2026-12-21T10:00:00.000Z',
    });
  });

  it('records nothing for denied messages or bots', async () => {
    const { adapter, ops } = makeAdapter();
    await handle(
      adapter,
      fakeMessage('!status', { author: { id: 'user-2', bot: false, username: 'x' } }),
    );
    await handle(
      adapter,
      fakeMessage('!status', { author: { id: 'user-1', bot: true, username: 'x' } }),
    );
    expect(ops.recorded).toHaveLength(0);
    expect(ops.submitted).toHaveLength(0);
  });

  it('records notifier sends at the sendTo choke point', async () => {
    const { adapter, ops } = makeAdapter();
    adapter.registerChannel('conv-1', { send: async () => ({}) });
    await adapter.sendAck('conv-1', 'Task accepted.');
    await adapter.sendResult('conv-1', 'done');
    expect(ops.recorded.map((r) => [r.kind, r.direction])).toEqual([
      ['ack', 'outbound'],
      ['result', 'outbound'],
    ]);
  });
});
