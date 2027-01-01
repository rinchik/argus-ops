import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrations.js';
import { Store } from '../src/db/store.js';
import { NativeDispatch, classifyTurn } from '../src/ingest/native-dispatch.js';
import type { TaskOperations } from '../src/ingest/service.js';
import { refForNativeId } from '../src/sessions/native-refs.js';

let dir: string;
let store: Store;

afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function fakeOps(submitted: { prompt: string }[]): TaskOperations {
  let counter = 0;
  return {
    async submit(input) {
      counter += 1;
      submitted.push({ prompt: input.prompt });
      return { task: { id: `task-${counter}` } as never, rejection: null };
    },
    async continueTask() {
      throw new Error('not used');
    },
    async cancel() {
      return { ok: true, reason: null };
    },
    getTask() {
      return null;
    },
    getConversation(id) {
      return { id, source: 'web' };
    },
    listTasksForConversation() {
      return { items: [], total: 0, limit: 50, offset: 0 };
    },
    createConversation() {
      return { id: 'conv-1' };
    },
    findConversation() {
      return null;
    },
    recordMessage() {
      // no-op
    },
  };
}

describe('native dispatch (05.2)', () => {
  it('binds a turn to the native session and is idempotent by key', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-dispatch-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    store.upsertNativeSession({ nativeId: 'native-1', ref: refForNativeId('native-1') });
    const submitted: { prompt: string }[] = [];
    const dispatch = new NativeDispatch(store, fakeOps(submitted), {
      runnerConnected: () => true,
      canDispatch: () => true,
    });
    const first = await dispatch.submit({
      nativeSessionRef: refForNativeId('native-1'),
      prompt: 'hello',
      idempotencyKey: 'key-1',
    });
    const second = await dispatch.submit({
      nativeSessionRef: refForNativeId('native-1'),
      prompt: 'hello',
      idempotencyKey: 'key-1',
    });
    expect(first.idempotent).toBe(false);
    expect(second).toMatchObject({ idempotent: true, taskId: first.taskId });
    expect(submitted).toHaveLength(1);
    expect(first.nativeSessionId).toBe('native-1');
  });

  it('conflicts on the same key with a different model, provider, thinking or prompt', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-dispatch-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    store.upsertNativeSession({ nativeId: 'native-1', ref: refForNativeId('native-1') });
    const submitted: string[] = [];
    const ops: TaskOperations = {
      async submit(input) {
        const task = store.createTask({
          conversationId: input.conversationId,
          source: input.source,
          prompt: input.prompt,
          piSessionId: input.piSessionId ?? null,
          model: input.model ?? null,
          provider: input.provider ?? null,
          thinkingLevel: input.thinkingLevel ?? null,
        });
        submitted.push(task.id);
        return { task: task as never, rejection: null };
      },
      async continueTask() {
        throw new Error('not used');
      },
      async cancel() {
        return { ok: true, reason: null };
      },
      getTask: (id) => store.getTask(id) as never,
      getConversation: (id) => ({ id, source: 'web' }) as never,
      listTasksForConversation: () => ({ items: [], total: 0, limit: 50, offset: 0 }) as never,
      createConversation: (input) => store.createConversation(input),
      findConversation: () => null,
      recordMessage() {},
    };
    const dispatch = new NativeDispatch(store, ops, {
      runnerConnected: () => true,
      canDispatch: () => true,
    });
    const ref = refForNativeId('native-1');
    const first = await dispatch.submit({
      nativeSessionRef: ref,
      prompt: 'hello',
      idempotencyKey: 'key-fp',
      model: 'local-1',
      provider: 'ollama',
      thinking: 'high',
    });
    await expect(
      dispatch.submit({
        nativeSessionRef: ref,
        prompt: 'hello',
        idempotencyKey: 'key-fp',
        model: 'other-1',
        provider: 'ollama',
        thinking: 'high',
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      dispatch.submit({
        nativeSessionRef: ref,
        prompt: 'hello',
        idempotencyKey: 'key-fp',
        model: 'local-1',
        provider: 'ollama',
        thinking: 'low',
      }),
    ).rejects.toMatchObject({ status: 409 });
    const replay = await dispatch.submit({
      nativeSessionRef: ref,
      prompt: 'hello',
      idempotencyKey: 'key-fp',
      model: 'local-1',
      provider: 'ollama',
      thinking: 'high',
    });
    expect(replay).toMatchObject({ taskId: first.taskId, idempotent: true });
    expect(submitted).toHaveLength(1);
  });

  it('conflicts when attachment set changes under the same key, both directions', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-dispatch-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    store.upsertNativeSession({ nativeId: 'native-1', ref: refForNativeId('native-1') });
    const ops: TaskOperations = {
      async submit(input) {
        const task = store.createTask({
          conversationId: input.conversationId,
          source: input.source,
          prompt: input.prompt,
          piSessionId: input.piSessionId ?? null,
          model: input.model ?? null,
          provider: input.provider ?? null,
          thinkingLevel: input.thinkingLevel ?? null,
        });
        const message = store.appendMessage({
          conversationId: input.conversationId,
          taskId: task.id,
          role: 'user',
          content: input.prompt,
        });
        for (const attachment of input.attachments ?? []) {
          store.createAttachment({
            id: attachment.id,
            messageId: message.id,
            taskId: task.id,
            filename: attachment.filename,
            mimeType: attachment.mimeType,
            sizeBytes: attachment.sizeBytes,
            sha256: attachment.id.replace(/\.[^.]+$/, ''),
            source: input.source,
          });
        }
        return { task: task as never, rejection: null };
      },
      async continueTask() {
        throw new Error('not used');
      },
      async cancel() {
        return { ok: true, reason: null };
      },
      getTask: (id) => store.getTask(id) as never,
      getConversation: (id) => ({ id, source: 'web' }) as never,
      listTasksForConversation: () => ({ items: [], total: 0, limit: 50, offset: 0 }) as never,
      createConversation: (input) => store.createConversation(input),
      findConversation: () => null,
      recordMessage() {},
    };
    const dispatch = new NativeDispatch(store, ops, {
      runnerConnected: () => true,
      canDispatch: () => true,
    });
    const ref = refForNativeId('native-1');
    const attachment = {
      id: 'a'.repeat(64) + '.png',
      filename: 'a.png',
      mimeType: 'image/png',
      sizeBytes: 3,
    };
    const first = await dispatch.submit({
      nativeSessionRef: ref,
      prompt: 'hello',
      idempotencyKey: 'key-att',
      model: 'local-1',
      provider: 'ollama',
    });
    await expect(
      dispatch.submit({
        nativeSessionRef: ref,
        prompt: 'hello',
        idempotencyKey: 'key-att',
        model: 'local-1',
        provider: 'ollama',
        attachments: [attachment],
      }),
    ).rejects.toMatchObject({ status: 409 });
    const replay = await dispatch.submit({
      nativeSessionRef: ref,
      prompt: 'hello',
      idempotencyKey: 'key-att',
      model: 'local-1',
      provider: 'ollama',
    });
    expect(replay).toMatchObject({ taskId: first.taskId, idempotent: true });
    // Reverse direction: attachment first, then bare.
    await dispatch.submit({
      nativeSessionRef: ref,
      prompt: 'hello',
      idempotencyKey: 'key-att2',
      model: 'local-1',
      provider: 'ollama',
      attachments: [attachment],
    });
    await expect(
      dispatch.submit({
        nativeSessionRef: ref,
        prompt: 'hello',
        idempotencyKey: 'key-att2',
        model: 'local-1',
        provider: 'ollama',
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('accepts an image-only turn with an empty prompt and rejects a bare empty prompt', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-dispatch-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    store.upsertNativeSession({ nativeId: 'native-1', ref: refForNativeId('native-1') });
    const submitted: { prompt: string }[] = [];
    const dispatch = new NativeDispatch(store, fakeOps(submitted), {
      runnerConnected: () => true,
      canDispatch: () => true,
    });
    const result = await dispatch.submit({
      nativeSessionRef: refForNativeId('native-1'),
      prompt: '',
      attachments: [{ id: 'att-1', filename: 'shot.png', mimeType: 'image/png', sizeBytes: 12 }],
    });
    expect(result.idempotent).toBe(false);
    expect(submitted).toEqual([{ prompt: '' }]);
    await expect(
      dispatch.submit({ nativeSessionRef: refForNativeId('native-1'), prompt: '' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects offline and CLI-owned profiles with 503', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-dispatch-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    store.upsertNativeSession({ nativeId: 'native-1', ref: refForNativeId('native-1') });
    const offline = new NativeDispatch(store, fakeOps([]), {
      runnerConnected: () => false,
      canDispatch: () => true,
    });
    await expect(
      offline.submit({ nativeSessionRef: refForNativeId('native-1'), prompt: 'x' }),
    ).rejects.toMatchObject({ status: 503 });
    const cliOwned = new NativeDispatch(store, fakeOps([]), {
      runnerConnected: () => true,
      canDispatch: () => false,
    });
    await expect(
      cliOwned.submit({ nativeSessionRef: refForNativeId('native-1'), prompt: 'x' }),
    ).rejects.toMatchObject({ status: 503 });
  });

  it('classifies steer, follow-up, and auxiliary turns', () => {
    expect(classifyTurn({ activeRun: true })).toBe('steer');
    expect(classifyTurn({ activeRun: false })).toBe('follow-up');
    expect(classifyTurn({ activeRun: true, auxiliary: true })).toBe('auxiliary');
  });
});
