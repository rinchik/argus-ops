import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentCommandError, isPromptRejectedError, sendAgentCommand } from './agent-client';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubTasks(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('sendAgentCommand prompt errors', () => {
  it('preserves HTTP 400 status/code and marks it a definite rejection', async () => {
    stubTasks(400, { error: { code: 'invalid_prompt', message: 'prompt rejected by server' } });
    const error = await sendAgentCommand('ns_1', {
      type: 'prompt',
      message: 'hello',
      idempotencyKey: 'key-400',
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AgentCommandError);
    expect(error).toMatchObject({
      status: 400,
      code: 'invalid_prompt',
      message: 'prompt rejected by server',
      accepted: false,
    });
    expect(isPromptRejectedError(error)).toBe(true);
  });

  it('keeps 5xx and transport failures uncertain', async () => {
    stubTasks(503, { error: { code: 'runner_offline', message: 'runner is offline' } });
    const error = await sendAgentCommand('ns_1', { type: 'prompt', message: 'hello' }).catch(
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ status: 503, code: 'runner_offline', accepted: undefined });
    expect(isPromptRejectedError(error)).toBe(false);
  });

  it('passes the caller idempotency key through to task creation', async () => {
    const fetchMock = stubTasks(200, { taskId: 'task-1', idempotent: false });
    await sendAgentCommand('ns_1', {
      type: 'prompt',
      message: 'hello',
      provider: 'ollama',
      modelId: 'local-1',
      idempotencyKey: 'stable-key-1',
    });
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(JSON.parse(String(calls[0]?.[1].body))).toMatchObject({
      idempotencyKey: 'stable-key-1',
      model: 'local-1',
      provider: 'ollama',
    });
  });
});
