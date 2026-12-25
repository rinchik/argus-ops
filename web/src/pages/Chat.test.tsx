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
