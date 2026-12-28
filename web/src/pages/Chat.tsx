import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api/client.js';
import type { Message, Task } from '../api/types.js';
import type { NativeSessionSummary } from '../api/client.js';
import { CopyButton, EmptyState, ErrorState, Loading } from '../components/ui.js';
import { MarkdownView } from '../components/MarkdownView.js';
import { Attachments } from '../components/Attachments.js';
import { formatDateTime } from '../lib/format.js';

/**
 * Web chat (Phase 7): the primary, VPN-reachable interface. Submits go
 * through POST /v1/tasks into the shared ingest pipeline (source='web');
 * results arrive as persisted messages, polled here. No Discord needed.
 */
export function Chat() {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [nativeMode, setNativeMode] = useState(false);
  const [nativeSessions, setNativeSessions] = useState<NativeSessionSummary[]>([]);
  const [selectedRef, setSelectedRef] = useState<string>('');
  const [models, setModels] = useState<{ id: string; provider: string; available: boolean }[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [thinkingLevel, setThinkingLevel] = useState<string>('');
  const [liveText, setLiveText] = useState<string>('');
  const [ownership, setOwnership] = useState<{ state: string; epoch: number } | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async (id: string) => {
    try {
      const [page, taskPage] = await Promise.all([
        api.messages(id, { limit: 50 }),
        api.tasks({ conversationId: id, limit: 10 }),
      ]);
      setMessages([...page.items].reverse());
      setTasks(taskPage.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'failed to load thread');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    // The native endpoint identifies the configured mode even
    // before the worker has acquired the profile.
    api
      .runnerStatus()
      .then(async (status) => {
        if (cancelled || status.synthetic) return;
        setNativeMode(true);
        const profile = await api.piProfile().catch(() => null);
        if (cancelled) return;
        if (profile) setOwnership(profile);
        void api
          .approvals()
          .then((a) => setPendingApprovals(a.items.filter((x) => x.status === 'pending').length))
          .catch(() => undefined);
      })
      .catch(() => {
        // Legacy mode when the runner is offline/unconfigured.
      });
    api
      .conversations({ limit: 200 })
      .then((page) => {
        if (cancelled) return;
        const web = page.items.find((c) => c.source === 'web');
        if (web) {
          setConversationId(web.id);
          void refresh(web.id);
        }
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'failed to load chat');
        setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => {
    if (!nativeMode || ownership?.state !== 'browser') return;
    let cancelled = false;
    void api
      .nativeSessions()
      .then((page) => {
        if (cancelled) return;
        setNativeSessions(page.items);
        setSelectedRef((current) =>
          page.items.some((session) => session.ref === current)
            ? current
            : (page.items[0]?.ref ?? ''),
        );
      })
      .catch(() => undefined);
    void api
      .nativeModels()
      .then((page) => {
        if (cancelled) return;
        setModels(page.models);
        setSelectedModel((current) =>
          page.models.some((model) => model.id === current) ? current : '',
        );
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [nativeMode, ownership?.state, ownership?.epoch]);

  useEffect(() => {
    if (!conversationId) return;
    pollRef.current = setInterval(() => void refresh(conversationId), 3000);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [conversationId, refresh]);

  const submit = async (prompt: string) => {
    const text = prompt.trim();
    if ((!text && pendingFiles.length === 0) || sending) return;
    setSending(true);
    setError(null);
    try {
      const attachmentIds: string[] = [];
      for (const file of pendingFiles) {
        const uploaded = await api.uploadAttachment(file);
        attachmentIds.push(uploaded.attachment.id);
      }
      const result = await api.submitTask({
        ...(text ? { prompt: text } : {}),
        conversationId: conversationId ?? undefined,
        ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
        ...(nativeMode && selectedRef
          ? {
              nativeSessionRef: selectedRef,
              ...(selectedModel ? { model: selectedModel } : {}),
              ...(thinkingLevel ? { thinking: thinkingLevel } : {}),
              idempotencyKey: crypto.randomUUID(),
            }
          : {}),
      });
      if (result.conversation_id) {
        setConversationId(result.conversation_id);
        await refresh(result.conversation_id);
      }
      if (nativeMode && result.taskId) {
        // Live cursor-based progress: stream run.delta text
        // until the task settles, then refresh the thread.
        setLiveText('');
        let afterSeq = 0;
        const deadline = Date.now() + 120_000;
        while (Date.now() < deadline) {
          try {
            const page = await api.taskEvents(result.taskId, { afterSeq, limit: 100 });
            afterSeq = page.items.at(-1)?.seq ?? afterSeq;
            for (const event of page.items) {
              if (event.event_type === 'run.delta') {
                try {
                  const raw =
                    typeof event.payload === 'string'
                      ? (JSON.parse(event.payload) as { text?: unknown })
                      : event.payload;
                  const text = (raw as { text?: unknown }).text;
                  if (typeof text === 'string') setLiveText((prev) => prev + text);
                } catch {
                  // Malformed event payloads are ignored.
                }
              }
            }
            const task = await api.task(result.taskId).catch(() => null);
            if (task && (task.task.status === 'completed' || task.task.status === 'failed')) break;
          } catch {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        setLiveText('');
        if (conversationId) await refresh(conversationId);
      }
      setDraft('');
      setPendingFiles([]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'failed to send');
    } finally {
      setSending(false);
    }
  };

  const continueLast = async () => {
    const last = tasks[0];
    if (!last || !draft.trim() || sending) return;
    setSending(true);
    setError(null);
    try {
      const result = await api.continueTask(last.id, draft.trim());
      setConversationId(result.conversation_id);
      await refresh(result.conversation_id);
      setDraft('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'failed to continue task');
    } finally {
      setSending(false);
    }
  };

  const abortLast = async () => {
    const active = tasks.find((t) => t.status === 'queued' || t.status === 'running');
    if (!active) return;
    try {
      await api.cancelTask(active.id);
      await refresh(conversationId ?? '');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'failed to cancel task');
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>Chat</h1>
        <p className="muted">
          Local web chat (source: web). No Discord required. Conversation is created on first
          message.
        </p>
      </div>
      {error ? (
        <ErrorState error={new Error(error)} onRetry={() => void refresh(conversationId ?? '')} />
      ) : null}
      {!loaded ? (
        <Loading />
      ) : !conversationId && messages.length === 0 ? (
        <EmptyState title="No web conversation yet.">Send a message below to start one.</EmptyState>
      ) : null}
      {messages.length > 0 ? (
        <ol className="thread">
          {messages.map((message) => (
            <li
              key={message.id}
              className={`thread-message role-${message.role} direction-${message.direction ?? 'unknown'}`}
            >
              <header>
                <span className="badge badge-role">{message.role}</span>
                {message.kind ? <span className="badge">{message.kind}</span> : null}
                {message.sender_display_name ? <span>{message.sender_display_name}</span> : null}
                <time className="muted" title={`Persisted ${formatDateTime(message.created_at)}`}>
                  {formatDateTime(message.sent_at ?? message.created_at)}
                </time>
                {message.task_id ? (
                  <Link to={`/tasks/${message.task_id}`} className="mono">
                    task {message.task_id.slice(0, 8)}…
                  </Link>
                ) : null}
                <CopyButton text={message.content} label="Copy" />
              </header>
              {message.role === 'assistant' ? (
                <MarkdownView content={message.content} />
              ) : (
                <p className="plain-text">{message.content}</p>
              )}
              <Attachments attachments={message.attachments ?? []} />
            </li>
          ))}
        </ol>
      ) : null}
      {nativeMode ? (
        <p className="muted" data-testid="ownership-state">
          Profile: {ownership?.state ?? 'unknown'} (epoch {ownership?.epoch ?? '—'})
          {ownership?.state === 'released' ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                void api
                  .acquireProfile(crypto.randomUUID())
                  .then(() => api.piProfile())
                  .then(setOwnership)
                  .catch((err: unknown) =>
                    setError(err instanceof ApiError ? err.message : 'acquire failed'),
                  );
              }}
            >
              Acquire profile
            </button>
          ) : ownership?.state === 'browser' ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                void api
                  .releaseProfile()
                  .then(() => api.piProfile())
                  .then(setOwnership)
                  .catch((err: unknown) =>
                    setError(err instanceof ApiError ? err.message : 'release failed'),
                  );
              }}
            >
              Release profile
            </button>
          ) : null}
          {pendingApprovals > 0 ? (
            <Link to="/native"> {pendingApprovals} pending approval(s)</Link>
          ) : null}
        </p>
      ) : null}
      {nativeMode ? (
        <label>
          Model
          <select
            aria-label="Model"
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
          >
            <option value="">Pi default</option>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.id}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {nativeMode ? (
        <label>
          Thinking
          <select
            aria-label="Thinking level"
            value={thinkingLevel}
            onChange={(e) => setThinkingLevel(e.target.value)}
          >
            <option value="">Default</option>
            {['off', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {liveText ? <p aria-label="Live response">{liveText}</p> : null}
      {nativeMode ? (
        <label>
          Native session
          <select
            aria-label="Native session"
            value={selectedRef}
            onChange={(e) => setSelectedRef(e.target.value)}
            disabled={nativeSessions.length === 0}
          >
            {nativeSessions.length === 0 ? (
              <option value="">No native sessions mapped yet</option>
            ) : (
              nativeSessions.map((session) => (
                <option key={session.ref} value={session.ref}>
                  {session.title ?? session.ref.slice(0, 8)}…
                </option>
              ))
            )}
          </select>
        </label>
      ) : null}
      <form
        className="filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(draft);
        }}
      >
        <label>
          Message
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ask about your infrastructure…"
            aria-label="Message"
          />
        </label>
        <label>
          Attachments
          <input
            type="file"
            multiple
            aria-label="Attachments"
            onChange={(e) => setPendingFiles([...(e.target.files ?? [])].slice(0, 4))}
          />
        </label>
        {pendingFiles.length > 0 ? (
          <span className="muted">{pendingFiles.map((f) => f.name).join(', ')}</span>
        ) : null}
        <button
          type="submit"
          className="btn"
          disabled={sending || (!draft.trim() && pendingFiles.length === 0)}
        >
          Send
        </button>
        <button type="button" className="btn" onClick={() => void submit('!status')}>
          Status
        </button>
        <button type="button" className="btn" onClick={() => void continueLast()}>
          Continue last
        </button>
        <button type="button" className="btn" onClick={() => void abortLast()}>
          Abort active
        </button>
      </form>
    </div>
  );
}
