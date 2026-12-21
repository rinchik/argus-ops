import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { CopyButton, EmptyState, ErrorState, Loading, Pagination } from '../components/ui.js';
import { MarkdownView } from '../components/MarkdownView.js';
import { Attachments } from '../components/Attachments.js';
import { formatDateTime } from '../lib/format.js';

export function ConversationDetail() {
  const { id = '' } = useParams();
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 50;
  const messagesQuery = useMemo(() => ({ q: query || undefined, limit, offset }), [query, offset]);
  const conversation = useApi(
    () =>
      api.conversations({ limit: 200 }).then((page) => page.items.find((c) => c.id === id) ?? null),
    [id],
  );
  const messages = useApi(() => api.messages(id, messagesQuery), [JSON.stringify(messagesQuery)]);

  return (
    <div className="page">
      <p>
        <Link to="/conversations">← Conversations</Link>
      </p>
      <div className="page-head">
        <h1>
          Conversation <span className="mono">{id.slice(0, 8)}…</span>
        </h1>
        {conversation.data ? (
          <p className="muted">
            {conversation.data.source} · channel {conversation.data.channel_id}
            {conversation.data.guild_id ? ` · guild ${conversation.data.guild_id}` : ''} · created{' '}
            {formatDateTime(conversation.data.created_at)}
          </p>
        ) : null}
      </div>
      <p className="muted">
        Historical record only — viewing this thread does not load it into any model session.
      </p>

      <form
        className="filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <label>
          Search this conversation
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="full-text search…"
          />
        </label>
        <button type="submit" className="btn">
          Search
        </button>
      </form>

      {messages.loading && !messages.data ? <Loading /> : null}
      {messages.error && !messages.data ? (
        <ErrorState error={messages.error} onRetry={messages.refresh} />
      ) : null}
      {messages.data && messages.data.items.length === 0 ? (
        <EmptyState title="No messages.">
          This conversation has no messages matching the filter.
        </EmptyState>
      ) : null}
      {messages.data && messages.data.items.length > 0 ? (
        <>
          {/* API returns newest first; display oldest first for reading. */}
          <ol className="thread">
            {[...messages.data.items].reverse().map((message) => (
              <li
                key={message.id}
                className={`thread-message role-${message.role} direction-${message.direction ?? 'unknown'}`}
              >
                <header>
                  <span className="badge badge-role">{message.role}</span>
                  {message.kind ? <span className="badge">{message.kind}</span> : null}
                  {message.direction ? <span className="badge">{message.direction}</span> : null}
                  {message.sender_display_name || message.sender_id ? (
                    <span>
                      {message.sender_display_name ?? message.sender_id}
                      {message.sender_id && message.sender_display_name
                        ? ` (${message.sender_id})`
                        : ''}
                    </span>
                  ) : null}
                  <time className="muted" title={`Persisted ${formatDateTime(message.created_at)}`}>
                    {formatDateTime(message.sent_at ?? message.created_at)}
                  </time>
                  {message.external_message_id ? (
                    <span className="mono muted">ext: {message.external_message_id}</span>
                  ) : null}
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
          <Pagination
            total={messages.data.total}
            limit={messages.data.limit}
            offset={messages.data.offset}
            onPage={setOffset}
          />
        </>
      ) : null}
    </div>
  );
}
