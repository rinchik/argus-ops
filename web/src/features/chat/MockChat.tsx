import { useEffect, useRef, useState } from 'react';
import type { NativeMessage } from '../../api/native-types.js';
import { createMockChatPort, type ChatPort } from './chat-port.js';
import { Composer } from './Composer.js';
import { MessageList } from './MessageList.js';

/**
 * Mock-mode chat (task 01.3). Wires Composer + MessageList to a
 * ChatPort — the synthetic mock by default. The live /chat route
 * keeps its 1.x API behavior; this component is the 2.0 shape
 * exercised with fake streaming. A failed send retains the draft.
 */
export function MockChat({ port = createMockChatPort() }: { port?: ChatPort }) {
  const [sessionId, setSessionId] = useState<string>('mock-session-1');
  const [messages, setMessages] = useState<NativeMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unsubscribe = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;
    port
      .listSessions('mock-project-1')
      .then((sessions) => {
        if (!cancelled && sessions[0]) setSessionId(sessions[0].id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      unsubscribe.current?.();
    };
  }, [port]);

  useEffect(() => {
    let cancelled = false;
    port
      .listMessages(sessionId)
      .then((found) => {
        if (!cancelled) setMessages(found);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [port, sessionId]);

  const send = () => {
    const text = draft.trim();
    if (text === '' || sending) return;
    setSending(true);
    setError(null);
    const userMessage: NativeMessage = {
      id: `mock-user-${Date.now()}`,
      sessionId,
      role: 'user',
      text,
      createdAt: new Date().toISOString(),
      toolCalls: [],
    };
    setMessages((prev) => [...prev, userMessage]);
    try {
      const assistantId = `mock-assistant-${Date.now()}`;
      let accumulated = '';
      unsubscribe.current = port.subscribe((event) => {
        if (event.sessionId !== sessionId) return;
        if (event.type === 'delta') {
          accumulated += event.text;
          setMessages((prev) => {
            const existing = prev.find((m) => m.id === assistantId);
            if (existing) {
              return prev.map((m) => (m.id === assistantId ? { ...m, text: accumulated } : m));
            }
            return [
              ...prev,
              {
                id: assistantId,
                sessionId,
                role: 'assistant',
                text: accumulated,
                createdAt: new Date().toISOString(),
                toolCalls: [],
              },
            ];
          });
        }
        if (event.type === 'done') {
          setSending(false);
          setDraft('');
        }
      });
      port.emitSyntheticStream(sessionId);
    } catch {
      setSending(false);
      setError('Send failed (mock). Your draft is retained.');
      // Draft retained on failure by design.
    }
  };

  const stop = () => {
    unsubscribe.current?.();
    unsubscribe.current = null;
    setSending(false);
  };

  return (
    <section className="mock-chat">
      <h2>Mock chat</h2>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <MessageList messages={messages} />
      <Composer value={draft} onChange={setDraft} onSend={send} onStop={stop} sending={sending} />
    </section>
  );
}
