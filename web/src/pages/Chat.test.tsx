import { cleanup, render, screen, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useNativeStream } from '../features/chat/useNativeStream.js';

afterEach(() => cleanup());

type Listener = (event: { data: string }) => void;

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  private listeners = new Map<string, Listener[]>();
  closed = false;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  emit(type: string, data: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) });
  }
  close(): void {
    this.closed = true;
  }
}

function Probe({ ref, runId }: { ref: string; runId: string | null }) {
  const state = useNativeStream(ref, runId);
  return (
    <div>
      <span data-testid="count">{state.events.length}</span>
      <span data-testid="cursor">{state.lastCursor}</span>
      <span data-testid="gap">{String(state.gap)}</span>
    </div>
  );
}

describe('useNativeStream (05.3)', () => {
  it('replays by cursor, drops duplicates, and flags gaps', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    FakeEventSource.instances = [];
    render(<Probe ref="ns_abc" runId="run-1" />);
    const source = FakeEventSource.instances[0];
    if (!source) throw new Error('no EventSource');
    expect(source.url).toContain('after=0');
    act(() => source.emit('snapshot', { busy: true }));
    act(() => source.emit('event', { cursor: 1, type: 'message', payload: { text: 'hi' } }));
    act(() => source.emit('event', { cursor: 1, type: 'message', payload: { text: 'hi' } }));
    expect(screen.getByTestId('count').textContent).toBe('1');
    act(() => source.emit('gap', { from: 1, to: 4 }));
    expect(screen.getByTestId('gap').textContent).toBe('true');
    vi.unstubAllGlobals();
  });
});

describe('Chat native mode (04.9e5b)', () => {
  it('allows acquiring a released profile before loading sessions and models, then binds submissions', async () => {
    const calls: { url: string; body: unknown }[] = [];
    let profileState = 'released';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, body });
        const json = (value: unknown, status = 200) =>
          new Response(JSON.stringify(value), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        if (url.includes('/v1/runner/status')) return json({ connected: false, synthetic: false });
        if (url.includes('/v1/native-sessions'))
          return json({
            items: [
              {
                ref: 'ref-1',
                title: 'Synthetic',
                projectScope: null,
                busy: false,
                messageCount: 0,
                createdAt: '2026-12-26T00:00:00.000Z',
                updatedAt: '2026-12-26T00:00:00.000Z',
              },
            ],
          });
        if (url.includes('/v1/native-resources/models'))
          return json({
            models: [{ id: 'fake-local/fake-1', provider: 'local', available: true }],
          });
        if (url.includes('/v1/pi-profile/acquire')) {
          profileState = 'browser';
          return json({ epoch: 2 });
        }
        if (url.includes('/v1/pi-profile'))
          return json({
            state: profileState,
            epoch: profileState === 'browser' ? 2 : 1,
            owner: null,
          });
        if (url.includes('/v1/approvals')) return json({ items: [] });
        if (url.includes('/v1/conversations')) return json({ items: [] });
        if (url.endsWith('/v1/tasks') && init?.method === 'POST')
          return json({ taskId: 'task-1', nativeSessionId: 'n-1' }, 201);
        return json({ items: [] });
      }),
    );
    const { default: React } = await import('react');
    const { MemoryRouter } = await import('react-router-dom');
    const { Chat } = await import('./Chat.js');
    render(React.createElement(MemoryRouter, null, React.createElement(Chat)));
    const acquire = await screen.findByRole('button', { name: 'Acquire profile' });
    expect(calls.some((call) => call.url.includes('/v1/native-sessions'))).toBe(false);
    expect(calls.some((call) => call.url.includes('/v1/native-resources/models'))).toBe(false);
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(acquire);
    await screen.findByRole('option', { name: /Synthetic/ });
    const input = screen.getByLabelText('Message') as HTMLInputElement;
    await act(async () => {
      input.focus();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Use fireEvent via testing-library if available through act input value set.
    fireEvent.change(input, { target: { value: 'hello native' } });
    fireEvent.submit(input.closest('form')!);
    await vi.waitFor(() => {
      expect(
        calls.some(
          (c) =>
            c.url.endsWith('/v1/tasks') &&
            (c.body as { nativeSessionRef?: string })?.nativeSessionRef === 'ref-1',
        ),
      ).toBe(true);
    });
    vi.unstubAllGlobals();
  });
});
