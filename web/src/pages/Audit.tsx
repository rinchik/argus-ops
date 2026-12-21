import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { auditSummary, filterAuditEntries } from '../lib/audit.js';
import { EmptyState, ErrorState, Loading, OriginBadge, Pagination } from '../components/ui.js';
import { JsonView } from '../components/JsonView.js';
import { formatDateTime } from '../lib/format.js';
import type { AuditEntry } from '../api/types.js';

export function Audit() {
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [model, setModel] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [taskId, setTaskId] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  const limit = 50;

  const query = useMemo(
    () => ({
      kind: kind || undefined,
      status: status || undefined,
      model: model || undefined,
      from: from || undefined,
      to: to || undefined,
      taskId: taskId.trim() || undefined,
      conversationId: conversationId.trim() || undefined,
      limit,
      offset,
    }),
    [kind, status, model, from, to, taskId, conversationId, offset],
  );
  const { data, loading, error, refresh } = useApi(() => api.audit(query), [JSON.stringify(query)]);

  const visible = useMemo(
    () =>
      data
        ? filterAuditEntries(data.items, { kind: '', origin: '', status: '', model: '', search })
        : [],
    [data, search],
  );

  return (
    <div className="page">
      <div className="page-head">
        <h1>Audit</h1>
        <p className="muted">
          Task transitions, tool executions, failures, cancellations and approvals from persisted
          records. <strong>Tool results</strong> are actual executions;{' '}
          <strong>model output</strong> is model-generated text and never evidence of an action.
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
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All kinds</option>
            {['transition', 'tool', 'execution', 'model', 'approval'].map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <input
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            placeholder="e.g. completed"
          />
        </label>
        <label>
          Model
          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="exact model id"
          />
        </label>
        <label>
          Task ID
          <input value={taskId} onChange={(e) => setTaskId(e.target.value)} placeholder="uuid" />
        </label>
        <label>
          Conversation ID
          <input
            value={conversationId}
            onChange={(e) => setConversationId(e.target.value)}
            placeholder="uuid"
          />
        </label>
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label>
          Text filter
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="filter loaded page…"
          />
        </label>
        <button type="submit" className="btn">
          Apply
        </button>
      </form>

      {data && !data.authorization_events_available ? (
        <p className="muted" role="status">
          Authorization events are not persisted by the backend (denials are debug-logged only), so
          no authorization audit entries are shown — none are fabricated.
        </p>
      ) : null}

      {loading && !data ? <Loading /> : null}
      {error && !data ? <ErrorState error={error} onRetry={refresh} /> : null}
      {data && visible.length === 0 ? (
        <EmptyState title="No audit entries match these filters." />
      ) : null}
      {data && visible.length > 0 ? (
        <>
          <ul className="audit-list">
            {visible.map((entry: AuditEntry, index: number) => {
              const key = `${entry.at}-${entry.event_type}-${index}`;
              const open = expanded === key;
              return (
                <li key={key} className="audit-item">
                  <button
                    type="button"
                    className="audit-head"
                    aria-expanded={open}
                    onClick={() => setExpanded(open ? null : key)}
                  >
                    <time>{formatDateTime(entry.at)}</time>
                    <span className="badge">{entry.kind}</span>
                    <OriginBadge origin={entry.origin} />
                    <span className="mono">{entry.event_type}</span>
                    {entry.status ? (
                      <span className={`badge badge-${entry.status}`}>{entry.status}</span>
                    ) : null}
                    <span className="audit-summary">{auditSummary(entry)}</span>
                    <span aria-hidden="true">{open ? '▾' : '▸'}</span>
                  </button>
                  {open ? (
                    <div className="audit-body">
                      <p>
                        {entry.task_id ? (
                          <Link to={`/tasks/${entry.task_id}`}>
                            Task {entry.task_id.slice(0, 8)}…
                          </Link>
                        ) : (
                          'No task'
                        )}
                        {' · '}
                        {entry.execution_id ? (
                          <Link to={`/executions/${entry.execution_id}`}>
                            Execution {entry.execution_id.slice(0, 8)}…
                          </Link>
                        ) : (
                          'No execution'
                        )}
                        {entry.conversation_id ? (
                          <>
                            {' '}
                            ·{' '}
                            <Link to={`/conversations/${entry.conversation_id}`}>Conversation</Link>
                          </>
                        ) : null}
                        {entry.model ? (
                          <>
                            {' '}
                            · Model: <span className="mono">{entry.model}</span>
                          </>
                        ) : null}
                      </p>
                      <JsonView value={entry.payload} maxHeight={260} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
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
