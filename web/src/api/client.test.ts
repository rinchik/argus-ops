import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, apiWrite, setCsrfToken } from './client.js';

afterEach(() => {
  vi.unstubAllGlobals();
  setCsrfToken(null);
});

describe('02.5 authenticated client fixture', () => {
  it('sends cookie credentials and the in-memory CSRF token on writes', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);
    setCsrfToken('csrf-abc');
    await apiWrite('/v1/tasks', { prompt: 'hi' });
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.credentials).toBe('include');
    expect((init.headers as Record<string, string>)['x-csrf-token']).toBe('csrf-abc');
    expect((init.headers as Record<string, string>)['Authorization']).toBeUndefined();
  });

  it('sends cookie credentials on reads when a session is held', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ tasks: [] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    setCsrfToken('csrf-abc');
    await apiFetch('/v1/tasks');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(init.credentials).toBe('include');
  });
});
