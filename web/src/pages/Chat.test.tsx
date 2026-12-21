import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chat } from './Chat.js';

afterEach(() => vi.unstubAllGlobals());

describe('Chat page', () => {
  it('submits a task through the write API and shows the thread', async () => {
    const convId = '11111111-1111-4111-8111-111111111111';
    const taskId = '22222222-2222-4222-8222-222222222222';
    vi.stubGlobal('EventSource', undefined);
    const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url === '/v1/tasks') {
        expect(JSON.parse(String(init.body))).toEqual({ prompt: 'is cam up?' });
        return {
          ok: true,
          json: async () => ({
            task: {
              id: taskId,
              conversation_id: convId,
              source: 'web',
              status: 'queued',
              prompt: 'is cam up?',
              result: null,
              error: null,
              pi_session_id: null,
              model: null,
              follow_up_count: 0,
              created_at: '2026-12-21T10:00:00.000Z',
              started_at: null,
              finished_at: null,
              duration_ms: null,
              input_tokens: null,
              output_tokens: null,
              cache_read_tokens: null,
              cache_write_tokens: null,
            },
            conversation_id: convId,
          }),
        };
      }
      if (url.includes('/messages')) {
        return {
          ok: true,
          json: async () => ({
            items: [
              {
                id: 1,
                conversation_id: convId,
                task_id: taskId,
                role: 'user',
                content: 'is cam up?',
                created_at: '2026-12-21T10:00:00.000Z',
                direction: 'inbound',
                kind: 'task',
                sender_id: 'web',
                sender_display_name: 'Web chat',
                external_message_id: 'x',
                sent_at: '2026-12-21T10:00:00.000Z',
              },
            ],
            total: 1,
            limit: 50,
            offset: 0,
          }),
        };
      }
      if (url.includes('/v1/tasks')) {
        return {
          ok: true,
          json: async () => ({ items: [], total: 0, limit: 10, offset: 0 }),
        };
      }
      return {
        ok: true,
        json: async () => ({ items: [], total: 0, limit: 200, offset: 0 }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter>
        <Chat />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('No web conversation yet.')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'is cam up?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.getByText('is cam up?')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
      '/v1/tasks',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
