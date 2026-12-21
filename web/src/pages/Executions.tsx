import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { EmptyState, ErrorState, Loading, Pagination, StatusBadge } from '../components/ui.js';
import { formatDateTime, formatDurationMs, formatNumber } from '../lib/format.js';

export function Executions() {
  const [status, setStatus] = useState('');
  const [model, setModel] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 25;
  const search = useMemo(
    () => ({ status: status || undefined, model: model || undefined, limit, offset }),
    [status, model, offset],
  );
  const { data, loading, error, refresh } = useApi(
    () => api.executions(search),
    [JSON.stringify(search)],
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>Executions</h1>
        <p className="muted">Every dispatch attempt, with its streamed event record.</p>
      </div>
      <form
        className="filter-bar"
        onSubmit={(event) => {
          event.preventDefault();
          setOffset(0);
        }}
      >
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {['running', 'completed', 'failed', 'cancelled', 'interrupted'].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          Model
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="exact model id"
          />
        </label>
        <button type="submit" className="btn">
          Apply
        </button>
      </form>

      {loading && !data ? <Loading /> : null}
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {data && data.items.length === 0 ? (
        <EmptyState title="No executions match these filters." />
      ) : null}
      {data && data.items.length > 0 ? (
        <>
          <table className="table">
            <thead>
              <tr>
                <th>Execution</th>
                <th>Task</th>
                <th>Status</th>
                <th>Model</th>
                <th>Pi session</th>
                <th>Duration</th>
                <th>Tokens</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((execution) => (
                <tr key={execution.id}>
                  <td>
                    <Link to={`/executions/${execution.id}`}>{execution.id.slice(0, 8)}…</Link>
                  </td>
                  <td>
                    <Link to={`/tasks/${execution.task_id}`}>{execution.task_id.slice(0, 8)}…</Link>
                  </td>
                  <td>
                    <StatusBadge status={execution.status} />
                  </td>
                  <td className="mono">{execution.model ?? '—'}</td>
                  <td className="mono">{execution.pi_session_id ?? '—'}</td>
                  <td>{formatDurationMs(execution.duration_ms)}</td>
                  <td>
                    {execution.input_tokens === null
                      ? '—'
                      : `${formatNumber(execution.input_tokens)} / ${formatNumber(execution.output_tokens)}`}
                  </td>
                  <td>{formatDateTime(execution.started_at)}</td>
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
