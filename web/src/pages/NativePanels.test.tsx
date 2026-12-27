import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { NativePanels } from './NativePanels.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch() {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method: init?.method ?? 'GET', body });
      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), {
          status,
          headers: { 'content-type': 'application/json' },
        });
      if (url.includes('/v1/native-resources/inventory')) return json({ resources: [] });
      if (url.includes('/v1/native-resources/models'))
        return json({
          models: [{ id: 'fake-local/fake-model-1', provider: 'local', available: true }],
        });
      if (url.includes('/v1/native-memory'))
        return json({
          records: [
            {
              id: 'mem-1',
              text: 'synthetic memory',
              revision: 1,
              updatedAt: '2026-12-26T00:00:00.000Z',
            },
          ],
        });
      if (url.includes('/v1/native-files/roots')) return json({ roots: [] });
      if (url.includes('/v1/native-terminals')) return json({ active: [] });
      if (url.includes('/v1/approvals') && init?.method !== 'POST')
        return json({
          items: [
            {
              id: 'appr-1',
              task_id: null,
              action: 'bash',
              status: 'pending',
              details: '{"tool":"bash","args":{"command":"touch marker"}}',
              requested_at: '2026-12-26T00:00:00.000Z',
              decided_at: null,
              decided_by: null,
            },
          ],
        });
      if (url.includes('/decide')) return json({ ok: true, id: 'appr-1', decision: 'approved' });
      return json({ items: [] });
    }),
  );
  return calls;
}

describe('NativePanels (04.9e5c)', () => {
  it('shows allowlisted models and memory records', async () => {
    stubFetch();
    render(
      <MemoryRouter>
        <NativePanels />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/fake-local\/fake-model-1/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Memory' }));
    expect(await screen.findByText('synthetic memory')).toBeTruthy();
  });

  it('decides a pending approval through the API', async () => {
    const calls = stubFetch();
    render(
      <MemoryRouter>
        <NativePanels />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Approvals' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.includes('/v1/approvals/appr-1/decide') &&
            (c.body as { decision?: string })?.decision === 'approved',
        ),
      ).toBe(true),
    );
  });
});
