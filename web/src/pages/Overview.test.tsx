import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { Overview } from './Overview.js';
import { getTheme, Layout } from '../components/Layout.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Overview page', () => {
  it('renders real overview data and unavailable states honestly', async () => {
    vi.stubGlobal('EventSource', undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          uptime_seconds: 3661,
          checks: { database: 'ok', pi: 'running', discord: 'disabled' },
          ollama: { available: false, baseUrl: null, models: [], error: 'connection refused' },
          pi: { running: true, provider: 'ollama', model: 'm1', tools: ['read'] },
          tasks_by_status: { completed: 2, failed: 1 },
          executions_by_status: {},
          active_tasks: [],
          total_tasks: 3,
          total_executions: 3,
          total_conversations: 1,
          total_messages: 4,
          tokens: {
            input: null,
            output: null,
            cache_read: null,
            cache_write: null,
            executions_with_usage: 0,
          },
          avg_duration_ms: null,
          recent_tasks: [],
          recent_messages: [],
        }),
      }),
    );
    render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('m1')).toBeInTheDocument());
    expect(screen.getAllByText(/ollama/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(screen.getByText('No active or queued tasks.')).toBeInTheDocument();
  });
});

describe('Overview recent messages attribution', () => {
  it('shows sender and kind, not role alone', async () => {
    vi.stubGlobal('EventSource', undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          uptime_seconds: 60,
          checks: { database: 'ok', pi: 'running', discord: 'disabled' },
          ollama: { available: false, baseUrl: null, models: [], error: 'no ollama' },
          pi: { running: true, provider: 'ollama', model: 'm1', tools: ['read'] },
          tasks_by_status: {},
          executions_by_status: {},
          active_tasks: [],
          total_tasks: 0,
          total_executions: 0,
          total_conversations: 1,
          total_messages: 1,
          tokens: {
            input: null,
            output: null,
            cache_read: null,
            cache_write: null,
            executions_with_usage: 0,
          },
          avg_duration_ms: null,
          recent_tasks: [],
          recent_messages: [
            {
              id: 1,
              conversation_id: 'c1',
              task_id: null,
              role: 'user',
              content: '!status',
              created_at: '2026-12-21T10:00:00.000Z',
              direction: 'inbound',
              kind: 'command',
              sender_id: 'user-1',
              sender_display_name: 'rinchik',
              external_message_id: 'msg-42',
              sent_at: '2026-12-21T10:00:00.000Z',
            },
          ],
        }),
      }),
    );
    render(
      <MemoryRouter>
        <Overview />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('rinchik')).toBeInTheDocument());
    expect(screen.getByText('command')).toBeInTheDocument();
  });
});

describe('responsive layout behaviour', () => {
  it('exposes a labelled navigation toggle and theme persistence', () => {
    localStorage.setItem('argus.theme', 'light');
    expect(getTheme()).toBe('light');
    render(
      <MemoryRouter>
        <Layout />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: /navigation/i })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Resources' })).toBeInTheDocument();
  });
});
