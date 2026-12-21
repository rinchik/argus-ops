import { describe, expect, it, vi, afterEach } from 'vitest';
import { api, buildUrl } from './client.js';

afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('builds query strings and skips empty values', () => {
    expect(buildUrl('/v1/tasks', { status: 'failed', q: '', limit: 10, offset: 0 })).toBe(
      '/v1/tasks?status=failed&limit=10&offset=0',
    );
  });

  it('sends a stored bearer token and surfaces API errors', async () => {
    localStorage.setItem('argus.apiToken', 'secret');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: { code: 'unauthorized', message: 'nope' } }),
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.tasks()).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/tasks',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer secret' }),
      }),
    );
    localStorage.removeItem('argus.apiToken');
  });

  it('parses successful JSON responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ items: [], total: 0, limit: 50, offset: 0 }),
      }),
    );
    await expect(api.executions()).resolves.toMatchObject({ total: 0 });
  });
});
