import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { EmptyState, ErrorState, Loading, Pagination } from '../components/ui.js';
import { formatDateTime, formatNumber } from '../lib/format.js';

export function Conversations() {
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const search = useMemo(
    () => ({ q: query || undefined, from: from || undefined, to: to || undefined, limit, offset }),
    [query, from, to, offset],
  );
  const { data, loading, error, refresh } = useApi(
    () => api.conversations(search),
    [JSON.stringify(search)],
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>Conversations</h1>
        <p className="muted">
          Historical threads from the persisted store. Browsing history never injects it into the
          model — stored history and active model context are separate.
        </p>
      </div>
      <form
        className="filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <label>
          Search messages
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="full-text search…"
          />
        </label>
        <label>
          Activity from
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Activity to
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="submit" className="btn">
          Search
        </button>
      </form>

      {loading && !data ? <Loading /> : null}
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {data && data.items.length === 0 ? (
        <EmptyState title="No conversations found.">
          Try a different search or date range.
        </EmptyState>
      ) : null}
      {data && data.items.length > 0 ? (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>Conversation</th>
                <th>Source</th>
                <th>Channel</th>
                <th>Guild</th>
                <th>Tasks</th>
                <th>Messages</th>
                <th>Last activity</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((conversation) => (
                <tr key={conversation.id}>
                  <td>
                    <Link to={`/conversations/${conversation.id}`}>
                      {conversation.id.slice(0, 8)}…
                    </Link>
                  </td>
                  <td>{conversation.source}</td>
                  <td className="mono">{conversation.channel_id}</td>
                  <td className="mono">{conversation.guild_id ?? '—'}</td>
                  <td>{formatNumber(conversation.task_count ?? 0)}</td>
                  <td>{formatNumber(conversation.message_count ?? 0)}</td>
                  <td>{formatDateTime(conversation.last_activity_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination
            total={data.total}
            limit={data.limit}
            offset={data.offset}
            onPage={setOffset}
          />
        </>
      ) : null}
    </div>
  );
}
