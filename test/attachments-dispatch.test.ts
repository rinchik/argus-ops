import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { createLogger } from '../src/logging/logger.js';
import { MetricsRegistry } from '../src/metrics/registry.js';
import { MediaStore } from '../src/media/store.js';
import { SessionManager } from '../src/sessions/manager.js';
import { TaskManager } from '../src/tasks/manager.js';
import type { Notifier } from '../src/core/types.js';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png'),
]);
const TEXT = Buffer.from('log line one\nlog line two\n', 'utf8');

class FakePi extends EventEmitter {
  promptCalls: {
    message: string;
    images?: readonly { type: string; data: string; mimeType: string }[];
  }[] = [];
  modelInput: string[] = ['text', 'image'];
  emitImage = false;
  private settledResolvers: ((info: { aborted: boolean }) => void)[] = [];

  isRunning(): boolean {
    return true;
  }

  async newSession(): Promise<{ cancelled: boolean }> {
    return { cancelled: false };
  }
  async getState(): Promise<{ sessionId: string; model: { id: string } }> {
    return { sessionId: 'sess-1', model: { id: 'vision-model' } };
  }
  async getAvailableModels(): Promise<{ models: { id: string; input?: string[] }[] }> {
    return { models: [{ id: 'vision-model', input: this.modelInput }] };
  }
  async prompt(
    message: string,
    images?: readonly { type: string; data: string; mimeType: string }[],
  ): Promise<{ disposition: 'started' }> {
    this.promptCalls.push({ message, images });
    setTimeout(() => {
      this.emit('event', {
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'done' },
            ...(this.emitImage
              ? [{ type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' }]
              : []),
          ],
        },
      });
      this.emit('event', { type: 'agent_settled', aborted: false });
      for (const resolve of this.settledResolvers.splice(0)) resolve({ aborted: false });
    }, 0);
    return { disposition: 'started' };
  }
  async waitForSettled(): Promise<{ aborted: boolean }> {
    return new Promise((resolve) => this.settledResolvers.push(resolve));
  }
  async abort(): Promise<void> {}
}

let dir: string;
let store: Store;
let manager: TaskManager;

afterEach(async () => {
  await manager?.stop();
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function makeHarness() {
  dir = mkdtempSync(join(tmpdir(), 'argus-attach-'));
  const { db, fts5 } = openDatabase(join(dir, 'test.db'));
  runMigrations(db, fts5);
  store = new Store(db, fts5);
  const pi = new FakePi();
  const notifier: Notifier = {
    sendAck: () => Promise.resolve(),
    sendProgress: () => Promise.resolve(),
    sendResult: () => Promise.resolve(),
    sendError: () => Promise.resolve(),
  };
  manager = new TaskManager({
    store,
    pi: pi as unknown as ConstructorParameters<typeof TaskManager>[0]['pi'],
    sessions: new SessionManager(600_000),
    notifier,
    metrics: new MetricsRegistry(),
    logger: createLogger({ level: 'fatal', service: 'test', sink: () => undefined }),
    concurrency: 1,
    piTimeoutMs: 5_000,
    redactSecrets: true,
    progressEnabled: false,
    mediaStore: new MediaStore(join(dir, 'media')),
    workdir: join(dir, 'workspace'),
  });
  manager.start();
  return { pi, media: new MediaStore(join(dir, 'media')) };
}

async function waitForStatus(taskId: string, status: string): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 5_000) {
    if (store.getTask(taskId)?.status === status) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`task ${taskId} did not reach ${status}`);
}

describe('attachment dispatch', () => {
  it('sends images inline via the images field and records metadata', async () => {
    const { pi, media } = makeHarness();
    const stored = media.save(PNG, 'shot.png', 'web');
    const conversation = store.createConversation({
      source: 'web',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await manager.submit({
      conversationId: conversation.id,
      source: 'web',
      prompt: "what's wrong here?",
      notifyKey: conversation.id,
      attachments: [
        {
          id: stored.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        },
      ],
    });
    expect(task).not.toBeNull();
    await waitForStatus(task!.id, 'completed');
    expect(pi.promptCalls).toHaveLength(1);
    expect(pi.promptCalls[0]?.images).toHaveLength(1);
    expect(pi.promptCalls[0]?.images?.[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
    expect(Buffer.from(pi.promptCalls[0]?.images?.[0]?.data ?? '', 'base64').equals(PNG)).toBe(
      true,
    );
    expect(store.listAttachmentsForTask(task!.id)).toHaveLength(1);
  });

  it('sends an image-only turn with an empty prompt and no invented caption', async () => {
    const { pi, media } = makeHarness();
    const stored = media.save(PNG, 'shot.png', 'web');
    const conversation = store.createConversation({
      source: 'web',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await manager.submit({
      conversationId: conversation.id,
      source: 'web',
      prompt: '',
      notifyKey: conversation.id,
      attachments: [
        {
          id: stored.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        },
      ],
    });
    expect(task).not.toBeNull();
    await waitForStatus(task!.id, 'completed');
    expect(pi.promptCalls).toHaveLength(1);
    expect(pi.promptCalls[0]?.message).toBe('');
    expect(pi.promptCalls[0]?.images).toHaveLength(1);
    expect(store.getTask(task!.id)?.prompt).toBe('');
  });

  it('fails the task explicitly when the model declares no image input', async () => {
    const { pi, media } = makeHarness();
    pi.modelInput = ['text'];
    const stored = media.save(PNG, 'shot.png', 'web');
    const conversation = store.createConversation({
      source: 'web',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await manager.submit({
      conversationId: conversation.id,
      source: 'web',
      prompt: 'describe this',
      notifyKey: conversation.id,
      attachments: [
        {
          id: stored.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        },
      ],
    });
    await waitForStatus(task!.id, 'failed');
    expect(pi.promptCalls).toHaveLength(0);
    expect(store.getTask(task!.id)?.error).toContain('does not declare image input');
  });

  it('copies non-image files into a task-scoped workdir and names them in the prompt', async () => {
    const { pi, media } = makeHarness();
    const stored = media.save(TEXT, 'app.log', 'web');
    const conversation = store.createConversation({
      source: 'web',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await manager.submit({
      conversationId: conversation.id,
      source: 'web',
      prompt: 'inspect this log',
      notifyKey: conversation.id,
      attachments: [
        {
          id: stored.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        },
      ],
    });
    await waitForStatus(task!.id, 'completed');
    const prompt = pi.promptCalls[0]?.message ?? '';
    expect(prompt).toContain('Attached files');
    expect(prompt).toContain('app.log');
    const dest = join(dir, 'workspace', 'attachments', task!.id, 'app.log');
    expect(existsSync(dest)).toBe(true);
    expect(readFileSync(dest).equals(TEXT)).toBe(true);
    expect(pi.promptCalls[0]?.images).toBeUndefined();
  });

  it('stores result images as attachments of the assistant message (Phase 11)', async () => {
    const { pi } = makeHarness();
    pi.emitImage = true;
    const conversation = store.createConversation({
      source: 'web',
      channelId: 'c1',
      guildId: null,
    });
    const { task } = await manager.submit({
      conversationId: conversation.id,
      source: 'web',
      prompt: 'draw something',
      notifyKey: conversation.id,
    });
    await waitForStatus(task!.id, 'completed');
    const attachments = store.listAttachmentsForTask(task!.id);
    expect(attachments).toHaveLength(1);
    expect(attachments[0]?.mime_type).toBe('image/png');
    // Base64 must not leak into persisted message text.
    const messages = store.listMessages(conversation.id, { limit: 10 }).items;
    expect(messages.every((m) => !m.content.includes(PNG.toString('base64')))).toBe(true);
    expect(new MediaStore(join(dir, 'media')).read(attachments[0]!.id)?.data.equals(PNG)).toBe(
      true,
    );
  });
});
