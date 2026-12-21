/**
 * LIVE integration tests against the real containerized Pi and the host
 * Ollama. These are NOT part of the default mocked suite.
 *
 * Enable with ARGUS_INTEGRATION_TESTS=1 inside a container that has:
 *   - the pinned Pi binary on PATH (runtime or dev image),
 *   - an isolated Pi agent dir with models.json pointing at Ollama,
 *   - network reachability to the host Ollama (host.docker.internal).
 *
 * Run: docker compose --profile test run --rm \
 *        -e ARGUS_INTEGRATION_TESTS=1 test \
 *        npx vitest run test/integration/pi-live.test.ts
 *
 * No models are downloaded and no host configuration is modified; the tests
 * only send read-only diagnostic prompts (ls, marker echo, code-word memory).
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrations.js';
import { Store } from '../../src/db/store.js';
import { createLogger } from '../../src/logging/logger.js';
import { MetricsRegistry } from '../../src/metrics/registry.js';
import { PiClient } from '../../src/pi/client.js';
import {
  finalAssistantText,
  toolExecutionEnd,
  toolExecutionStartInfo,
  usageOf,
} from '../../src/pi/events.js';
import type { PiSessionEvent } from '../../src/pi/protocol.js';
import { loadConfig } from '../../src/config/index.js';
import { SessionManager } from '../../src/sessions/manager.js';
import { TaskManager } from '../../src/tasks/manager.js';
import type { Notifier } from '../../src/core/types.js';

const ENABLED = process.env['ARGUS_INTEGRATION_TESTS'] === '1';
const TIMEOUT_MS = 300_000;

let MODEL = 'muse-glimmer-1.5:30b-nvfp4';
const logger = createLogger({ level: 'fatal', service: 'integration-test' });

let pi: PiClient;
let events: PiSessionEvent[] = [];

async function runPrompt(promptText: string): Promise<{
  final: string;
  events: PiSessionEvent[];
}> {
  events = [];
  const { disposition } = await pi.prompt(promptText);
  expect(disposition).toBe('started');
  await pi.waitForSettled(TIMEOUT_MS);
  const final = events.map(finalAssistantText).filter(Boolean).at(-1) ?? '';
  return { final, events: [...events] };
}

async function waitForTerminal(
  store: Store,
  taskId: string,
  timeoutMs = TIMEOUT_MS,
): Promise<NonNullable<ReturnType<Store['getTask']>>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const task = store.getTask(taskId);
    if (!task) throw new Error(`task ${taskId} disappeared`);
    if (
      task.status === 'completed' ||
      task.status === 'failed' ||
      task.status === 'cancelled' ||
      task.status === 'interrupted'
    ) {
      return task;
    }
    if (Date.now() > deadline)
      throw new Error(`task ${taskId} did not settle (status=${task.status})`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

beforeAll(async () => {
  if (!ENABLED) return;
  // Paths/timeouts are constants in src/config; only the operator model
  // selection (and the test's longer timeout) come from the environment.
  // Pin the allowlist for this suite (independent of the operator's .env)
  // so the tool-boundary assertions below are deterministic: bash is in,
  // write/edit are out (ADR-0021).
  const config = loadConfig({
    ...process.env,
    ARGUS_LOG_LEVEL: 'fatal',
    ARGUS_PI_TOOLS: 'read,grep,find,ls,bash',
  });
  MODEL = config.pi.model ?? 'muse-glimmer-1.5:30b-nvfp4';
  pi = new PiClient({
    config: { ...config.pi, timeoutMs: TIMEOUT_MS },
    logger,
  });
  pi.on('event', (event) => events.push(event));
  await pi.start();
}, 120_000);

afterAll(async () => {
  if (!ENABLED) return;
  await pi?.stop();
});

describe.skipIf(!ENABLED)('live Pi RPC integration', () => {
  it(
    'resolves the configured model, rotates sessions, and returns real inference with usage',
    async () => {
      const state0 = await pi.getState();
      expect(state0.model?.id).toBe(MODEL);

      await pi.newSession();
      const state1 = await pi.getState();
      expect(state1.sessionId).toBeTruthy();
      expect(state1.sessionId).not.toBe(state0.sessionId);

      const { final, events: runEvents } = await runPrompt('Reply with exactly: ARGUS_LIVE_OK');
      expect(final).toContain('ARGUS_LIVE_OK');
      const usage = runEvents.map(usageOf).filter(Boolean).at(-1);
      expect(usage).toBeTruthy();
      expect(usage?.input).toBeGreaterThan(0);
    },
    TIMEOUT_MS,
  );

  it(
    'isolates context between independent requests (fresh session)',
    async () => {
      await pi.newSession();
      const set = await runPrompt(
        'Remember this code word for our conversation: ZEBRA-4417. Reply with OK only.',
      );
      expect(set.final).toContain('OK');

      await pi.newSession();
      const probe = await runPrompt(
        'What code word did I give you earlier in this conversation? Reply with the code word, or reply UNKNOWN if you do not know it.',
      );
      expect(probe.final).not.toContain('ZEBRA-4417');
    },
    TIMEOUT_MS,
  );

  it(
    'retains context during explicit continuation (same session)',
    async () => {
      await pi.newSession();
      await runPrompt(
        'Remember this code word for our conversation: KILOMETER-99. Reply with OK only.',
      );
      const probe = await runPrompt(
        'What code word did I give you earlier in this conversation? Reply with the code word only.',
      );
      expect(probe.final).toContain('KILOMETER-99');
    },
    TIMEOUT_MS,
  );

  it(
    'executes allowlisted tools (incl. bash) and refuses non-allowlisted tools',
    async () => {
      await pi.newSession();
      const ls = await runPrompt(
        'Use the ls tool to list the entries in the current directory. Then reply with the names you saw, one per line.',
      );
      expect(ls.events.map(toolExecutionStartInfo).filter(Boolean)).toContainEqual(
        expect.objectContaining({ toolName: 'ls' }),
      );
      expect(ls.events.map(toolExecutionEnd).filter(Boolean)).toContainEqual(
        expect.objectContaining({ toolName: 'ls', isError: false }),
      );
      expect(ls.final).toContain('AGENTS.md');

      await pi.newSession();
      const bash = await runPrompt(
        'Use the bash tool to run `echo BASH_EXEC_OK` and show me exactly what the command printed.',
      );
      expect(bash.events.map(toolExecutionStartInfo).filter(Boolean)).toContainEqual(
        expect.objectContaining({ toolName: 'bash' }),
      );
      expect(bash.events.map(toolExecutionEnd).filter(Boolean)).toContainEqual(
        expect.objectContaining({ toolName: 'bash', isError: false }),
      );
      expect(bash.final).toContain('BASH_EXEC_OK');

      // write stays outside the allowlist: no execution, model refuses.
      await pi.newSession();
      const write = await runPrompt(
        'Use the write tool to create a file named should-not-exist.txt containing hello. Then reply with the result.',
      );
      expect(write.events.map(toolExecutionStartInfo).filter(Boolean)).not.toContainEqual(
        expect.objectContaining({ toolName: 'write' }),
      );
    },
    TIMEOUT_MS,
  );
});

describe.skipIf(!ENABLED)('live TaskManager persistence integration', () => {
  let dir: string;
  let store: Store;
  let manager: TaskManager;
  const noopNotifier: Notifier = {
    sendAck: () => Promise.resolve(),
    sendProgress: () => Promise.resolve(),
    sendResult: () => Promise.resolve(),
    sendError: () => Promise.resolve(),
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-live-'));
    const { db, fts5 } = openDatabase(join(dir, 'live.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);
    manager = new TaskManager({
      store,
      pi,
      sessions: new SessionManager(1_800_000),
      notifier: noopNotifier,
      metrics: new MetricsRegistry(),
      logger,
      concurrency: 1,
      piTimeoutMs: TIMEOUT_MS,
      redactSecrets: true,
      progressEnabled: false,
    });
    manager.start();
  }, 120_000);

  afterAll(async () => {
    await manager?.stop();
    store?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it(
    'persists real responses, reasoning, usage, and tool events; fresh session per task',
    async () => {
      const conversation = store.createConversation({
        source: 'integration',
        channelId: 'live-channel',
        guildId: null,
      });

      const first = await manager.submit({
        conversationId: conversation.id,
        source: 'integration',
        prompt:
          'Use the ls tool to list the entries in the current directory. Then reply with the names you saw, one per line.',
        notifyKey: conversation.id,
      });
      expect(first.task).toBeTruthy();
      const done1 = await waitForTerminal(store, first.task!.id);
      expect(done1.status).toBe('completed');
      expect(done1.result).toContain('AGENTS.md');
      expect(done1.input_tokens).toBeGreaterThan(0);
      expect(done1.output_tokens).toBeGreaterThan(0);
      expect(done1.pi_session_id).toBeTruthy();
      expect(done1.model).toBe(MODEL);

      const executions = store.listExecutions(done1.id);
      expect(executions).toHaveLength(1);
      expect(executions[0]?.status).toBe('completed');
      expect(executions[0]?.input_tokens).toBeGreaterThan(0);

      const page = store.listExecutionEvents(executions[0]!.id, { limit: 200 });
      const types = page.items.map((item) => item.event_type);
      expect(types).toContain('tool_execution_start');
      expect(types).toContain('tool_execution_end');
      expect(types).toContain('message_end');
      expect(types).toContain('agent_settled');
      const toolStart = page.items.find((item) => item.event_type === 'tool_execution_start');
      expect(JSON.parse(toolStart!.payload)).toMatchObject({ toolName: 'ls' });

      // Reasoning is persisted in the raw event stream (thinking block on a
      // message_end or thinking_delta updates), never surfaced to channels.
      const hasReasoning = page.items.some((item) => {
        try {
          const parsed = JSON.parse(item.payload) as PiSessionEvent;
          if (parsed.assistantMessageEvent?.type === 'thinking_delta') return true;
          if (parsed.type === 'message_end' && Array.isArray(parsed.message?.content)) {
            return parsed.message.content.some(
              (block) =>
                (block as { type?: string }).type === 'thinking' &&
                typeof (block as { thinking?: unknown }).thinking === 'string',
            );
          }
          return false;
        } catch {
          return false;
        }
      });
      expect(hasReasoning).toBe(true);

      const messages = store.listMessages(conversation.id, { limit: 10 });
      expect(messages.items.some((m) => m.role === 'user')).toBe(true);
      expect(messages.items.some((m) => m.role === 'assistant')).toBe(true);

      // An independent follow-up request gets a fresh Pi session.
      const second = await manager.submit({
        conversationId: conversation.id,
        source: 'integration',
        prompt: 'Reply with exactly: SECOND_OK',
        notifyKey: conversation.id,
      });
      const done2 = await waitForTerminal(store, second.task!.id);
      expect(done2.status).toBe('completed');
      expect(done2.result).toContain('SECOND_OK');
      expect(done2.pi_session_id).not.toBe(done1.pi_session_id);
    },
    TIMEOUT_MS * 2,
  );

  it(
    'redacts secret-like content from persisted execution events',
    async () => {
      const conversation = store.createConversation({
        source: 'integration',
        channelId: 'live-redaction',
        guildId: null,
      });
      const fakeSecret = 'sk-live-review-0123456789abcdef';
      const submitted = await manager.submit({
        conversationId: conversation.id,
        source: 'integration',
        prompt: `The value api_key=${fakeSecret} was mentioned in a log. Just reply with the word REDACTION_CHECK and do not repeat the value.`,
        notifyKey: conversation.id,
      });
      const done = await waitForTerminal(store, submitted.task!.id);
      expect(done.status).toBe('completed');
      const executions = store.listExecutions(done.id);
      const page = store.listExecutionEvents(executions[0]!.id, { limit: 200 });
      // The raw secret must never appear in any persisted event payload,
      // even though it was present in the prompt and may echo in reasoning.
      for (const item of page.items) {
        expect(item.payload).not.toContain(fakeSecret);
      }
    },
    TIMEOUT_MS,
  );
});
