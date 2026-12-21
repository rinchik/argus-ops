import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConversationDetail } from './ConversationDetail.js';

afterEach(() => vi.unstubAllGlobals());

describe('ConversationDetail attribution', () => {
  it('renders sender, kind, direction, sent_at and external id for an attributed pair', async () => {
    const convId = '11111111-1111-4111-8111-111111111111';
    vi.stubGlobal('EventSource', undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/v1/conversations') && !url.includes('/messages')) {
          return {
            ok: true,
            json: async () => ({
              items: [
                {
                  id: convId,
                  source: 'discord',
                  channel_id: 'channel-1',
                  guild_id: 'guild-1',
                  title: null,
                  created_at: '2026-12-21T09:00:00.000Z',
                  last_activity_at: '2026-12-21T10:00:00.000Z',
                },
              ],
              total: 1,
              limit: 200,
              offset: 0,
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            items: [
              {
                id: 2,
                conversation_id: convId,
                task_id: null,
                role: 'assistant',
                content: 'No tasks yet for this conversation.',
                created_at: '2026-12-21T10:00:01.000Z',
                direction: 'outbound',
                kind: 'command',
                sender_id: null,
                sender_display_name: 'Argus Ops',
                external_message_id: null,
                sent_at: null,
              },
              {
                id: 1,
                conversation_id: convId,
                task_id: null,
                role: 'user',
                content: '!status',
                created_at: '2026-12-21T10:00:00.500Z',
                direction: 'inbound',
                kind: 'command',
                sender_id: 'user-1',
                sender_display_name: 'Rinchik',
                external_message_id: 'msg-42',
                sent_at: '2026-12-21T10:00:00.000Z',
              },
            ],
            total: 2,
            limit: 50,
            offset: 0,
          }),
        };
      }),
    );
    render(
      <MemoryRouter initialEntries={[`/conversations/${convId}`]}>
        <Routes>
          <Route path="/conversations/:id" element={<ConversationDetail />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('!status')).toBeInTheDocument());
    expect(screen.getByText(/Rinchik \(user-1\)/)).toBeInTheDocument();
    expect(screen.getByText('ext: msg-42')).toBeInTheDocument();
    expect(screen.getAllByText('command')).toHaveLength(2);
    expect(screen.getByText('inbound')).toBeInTheDocument();
    expect(screen.getByText('outbound')).toBeInTheDocument();
    expect(screen.getByText('No tasks yet for this conversation.')).toBeInTheDocument();
  });
});
