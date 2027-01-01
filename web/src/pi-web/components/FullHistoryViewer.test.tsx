import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../hooks/useI18n';
import type * as ArgusApi from '@/argus-api';
import { FullHistoryViewer } from './FullHistoryViewer';

const fetchSessionHistory = vi.fn();
const fetchFullSessionHistory = vi.fn();

vi.mock('@/argus-api', async (importOriginal) => {
  const actual = await importOriginal<typeof ArgusApi>();
  return {
    ...actual,
    fetchSessionHistory: (...args: unknown[]) => fetchSessionHistory(...args),
    fetchFullSessionHistory: (...args: unknown[]) => fetchFullSessionHistory(...args),
  };
});

const page = {
  sessionId: 'ns_test',
  cwd: '/workspace',
  leafId: 'm3',
  entries: [
    {
      id: 'm1',
      parentId: null,
      type: 'message',
      role: 'user',
      timestamp: '2026-12-31T20:00:00.000Z',
      content: [{ type: 'text', text: 'HISTORY_MARKER_OLD_QUESTION' }],
    },
    {
      id: 'm2',
      parentId: 'm1',
      type: 'message',
      role: 'assistant',
      timestamp: '2026-12-31T20:01:00.000Z',
      content: [{ type: 'text', text: 'HISTORY_MARKER_OLD_ANSWER' }],
    },
    {
      id: 'm3',
      parentId: 'm2',
      type: 'compaction',
      timestamp: '2026-12-31T20:02:00.000Z',
      details: 'COMPACTION_MARKER_SUMMARY',
    },
  ],
  hasMore: true,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('FullHistoryViewer', () => {
  it('opens a readable in-app view with a separate download action and no download on open', async () => {
    fetchSessionHistory.mockResolvedValue(page);
    const createObjectUrl = vi.fn(() => 'blob:should-not-happen');
    vi.stubGlobal('URL', { ...URL, createObjectURL: createObjectUrl });
    render(
      <I18nProvider>
        <FullHistoryViewer ref="ns_test" title="Test session" onClose={() => undefined} />
      </I18nProvider>,
    );
    expect(await screen.findByText('HISTORY_MARKER_OLD_QUESTION')).toBeInTheDocument();
    expect(screen.getByText('HISTORY_MARKER_OLD_ANSWER')).toBeInTheDocument();
    expect(screen.getByTestId('history-compaction-boundary')).toHaveTextContent(
      'COMPACTION_MARKER_SUMMARY',
    );
    expect(screen.getByRole('button', { name: /Load older messages/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download JSON/ })).toBeInTheDocument();
    await waitFor(() => expect(fetchSessionHistory).toHaveBeenCalledTimes(1));
    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(fetchFullSessionHistory).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
