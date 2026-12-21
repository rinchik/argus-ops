import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { EmptyState, ErrorState, Loading, Pagination, StatusBadge } from '../components/ui.js';
import { formatDateTime, formatDurationMs, formatNumber, truncate } from '../lib/format.js';

const STATUSES = ['', 'queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted'];

export function Tasks() {
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const status = params.get('status') ?? '';
  const offset = Number(params.get('offset') ?? 0) || 0;
  const limit = 25;

  const search = useMemo(
    () => ({
      status: status || undefined,
      q: query || undefined,
      from: from || undefined,
      to: to || undefined,
      limit,
      offset,
    }),
    [status, query, from, to, offset],
  );
  const { data, loading, error, refresh } = useApi(
    () => api.tasks(search),
    [JSON.stringify(search)],
  );

  const update = (patch: Record<string, string | number>): void => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value === '' || value === 0) next.delete(key);
      else next.set(key, String(value));
    }
    setParams(next);
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>Tasks</h1>
        <p className="muted">Durable task queue. Read-only: submission happens through Discord.</p>
      </div>
      <form
        className="filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          update({ offset: 0 });
        }}
      >
        <label>
          Search prompt
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="prompt text…"
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => update({ status: e.target.value, offset: 0 })}>
            {STATUSES.map((s) => (
              <option key={s || 'all'} value={s}>
                {s || 'All statuses'}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="submit" className="btn">
          Apply
        </button>
      </form>

      {loading && !data ? <Loading /> : null}
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {data && data.items.length === 0 ? (
        <EmptyState title="No tasks match these filters.">
          Tasks appear here as Discord prompts are accepted.
        </EmptyState>
      ) : null}
      {data && data.items.length > 0 ? (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Status</th>
                <th>Prompt</th>
                <th>Model</th>
                <th>Duration</th>
                <th>Tokens in / out</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((task) => (
                <tr key={task.id}>
                  <td>
                    <Link to={`/tasks/${task.id}`}>{task.id.slice(0, 8)}…</Link>
                  </td>
                  <td>
                    <StatusBadge status={task.status} />
                  </td>
                  <td>{truncate(task.prompt, 90)}</td>
                  <td className="mono">{task.model ?? '—'}</td>
                  <td>{formatDurationMs(task.duration_ms)}</td>
                  <td>
                    {task.input_tokens === null || task.output_tokens === null
                      ? '—'
                      : `${formatNumber(task.input_tokens)} / ${formatNumber(task.output_tokens)}`}
                  </td>
                  <td>{formatDateTime(task.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination
            total={data.total}
            limit={data.limit}
            offset={data.offset}
            onPage={(next) => update({ offset: next })}
          />
        </>
      ) : null}
    </div>
  );
}
