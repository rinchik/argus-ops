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

  it('treats oversize, invalid, failed and dropped uploads as definite rejections', async () => {
    const tinyPng = btoa('synthetic-png');
    // Oversize: guard fires before any fetch.
    const oversize = await sendAgentCommand('ns_1', {
      type: 'prompt',
      message: 'look',
      images: [{ data: 'A'.repeat(900_001), mimeType: 'image/png' }],
    }).catch((e: unknown) => e);
    expect(isPromptRejectedError(oversize)).toBe(true);
    expect(oversize).toMatchObject({ code: 'attachment_too_large', accepted: false });
    // Invalid base64 bytes: definite, actionable.
    const invalid = await sendAgentCommand('ns_1', {
      type: 'prompt',
      message: 'look',
      images: [{ data: 'not!base64', mimeType: 'image/png' }],
    }).catch((e: unknown) => e);
    expect(isPromptRejectedError(invalid)).toBe(true);
    expect(invalid).toMatchObject({ code: 'invalid_attachment', accepted: false });
    // HTTP failure on the first upload: definite; task POST never runs.
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/v1/attachments') return { ok: false, status: 500, json: async () => ({}) };
      throw new Error('task POST must not run');
    });
    vi.stubGlobal('fetch', fetchMock);
    const failed = await sendAgentCommand('ns_1', {
      type: 'prompt',
      message: 'look',
      images: [{ data: tinyPng, mimeType: 'image/png' }],
    }).catch((e: unknown) => e);
    expect(isPromptRejectedError(failed)).toBe(true);
    expect(failed).toMatchObject({ code: 'upload_failed', accepted: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Dropped upload connection: definite, not ambiguous.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network failure');
      }),
    );
    const dropped = await sendAgentCommand('ns_1', {
      type: 'prompt',
      message: 'look',
      images: [{ data: tinyPng, mimeType: 'image/png' }],
    }).catch((e: unknown) => e);
    expect(isPromptRejectedError(dropped)).toBe(true);
    expect(dropped).toMatchObject({ code: 'upload_failed', accepted: false });
    // Malformed JSON from a 200 upload: definite.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('bad json');
        },
      })),
    );
    const malformed = await sendAgentCommand('ns_1', {
      type: 'prompt',
      message: 'look',
      images: [{ data: tinyPng, mimeType: 'image/png' }],
    }).catch((e: unknown) => e);
    expect(isPromptRejectedError(malformed)).toBe(true);
    expect(malformed).toMatchObject({ code: 'upload_failed', accepted: false });
  });
});
