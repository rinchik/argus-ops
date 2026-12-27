import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import type { ExecutionEvent } from '../api/types.js';
import { useApi } from '../hooks/useApi.js';
import {
  CopyButton,
  DetailTable,
  EmptyState,
  ErrorState,
  Field,
  Loading,
  StatusBadge,
} from '../components/ui.js';
import { JsonView } from '../components/JsonView.js';
import { MarkdownView } from '../components/MarkdownView.js';
import { formatDateTime, formatDurationMs, formatNumber } from '../lib/format.js';

export function TaskDetail() {
  const { id = '' } = useParams();
  const { data, loading, error, refresh } = useApi(() => api.task(id), [id]);
  const [events, setEvents] = useState<ExecutionEvent[]>([]);
  const running = data?.task.status === 'queued' || data?.task.status === 'running';
  useEffect(() => {
    if (!running) return undefined;
    const poll = () => {
      void api
        .taskEvents(id, { limit: 200 })
        .then((page) => setEvents(page.items))
        .catch(() => undefined);
    };
    poll();
    const timer = setInterval(poll, 1500);
    return () => clearInterval(timer);
  }, [id, running]);
  if (loading) return <Loading label="Loading task…" />;
  if (error || !data) return <ErrorState error={error} onRetry={refresh} />;

  const { task, executions, status_history, approvals } = data;
  return (
    <div className="page">
      <p>
        <Link to="/tasks">← Tasks</Link>
      </p>
      <div className="page-head">
        <h1>
          Task <span className="mono">{task.id}</span>
        </h1>
        <StatusBadge status={task.status} />
      </div>

      <section className="card">
        <h2>Prompt</h2>
        <div className="row-actions">
          <CopyButton text={task.prompt} />
        </div>
        <MarkdownView content={task.prompt} />
      </section>

      <section className="card">
        <h2>Details</h2>
        <DetailTable>
          <Field label="Status">
            <StatusBadge status={task.status} />
          </Field>
          <Field label="Conversation">
            <Link to={`/conversations/${task.conversation_id}`}>
              {task.conversation_id.slice(0, 8)}…
            </Link>
          </Field>
          <Field label="Source">{task.source}</Field>
          <Field label="Model">{task.model ?? '—'}</Field>
          <Field label="Pi session">{task.pi_session_id ?? '—'}</Field>
          <Field label="Created">{formatDateTime(task.created_at)}</Field>
          <Field label="Started">{formatDateTime(task.started_at)}</Field>
          <Field label="Finished">{formatDateTime(task.finished_at)}</Field>
          <Field label="Duration">{formatDurationMs(task.duration_ms)}</Field>
          <Field label="Tokens">
            in {formatNumber(task.input_tokens)} · out {formatNumber(task.output_tokens)} · cache
            read {formatNumber(task.cache_read_tokens)} · cache write{' '}
            {formatNumber(task.cache_write_tokens)}
          </Field>
          <Field label="Follow-ups">{task.follow_up_count}</Field>
        </DetailTable>
      </section>

      {running ? (
        <section className="card">
          <h2>Live events</h2>
          {events.length === 0 ? (
            <p className="muted">Waiting for worker events…</p>
          ) : (
            <ul>
              {events.map((event) => {
                const payload =
                  typeof event.payload === 'string' ? event.payload : JSON.stringify(event.payload);
                return (
                  <li key={event.id}>
                    <span className="badge">{event.event_type}</span>{' '}
                    <span className="mono">{payload.slice(0, 200)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}
      {task.result ? (
        <section className="card">
          <h2>Final response</h2>
          <MarkdownView content={task.result} />
        </section>
      ) : null}
      {task.error ? (
        <section className="card">
          <h2>Error</h2>
          <p className="error-text">{task.error}</p>
        </section>
      ) : null}

      <section className="card">
        <h2>Executions ({executions.length})</h2>
        {executions.length === 0 ? (
          <EmptyState title="No executions yet.">The task has not been dispatched.</EmptyState>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Execution</th>
                <th>Status</th>
                <th>Model</th>
                <th>Pi session</th>
                <th>Duration</th>
                <th>Tokens</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {executions.map((execution) => (
                <tr key={execution.id}>
                  <td>
                    <Link to={`/executions/${execution.id}`}>{execution.id.slice(0, 8)}…</Link>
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
        )}
      </section>

      <section className="card">
        <h2>Status history</h2>
        <JsonView value={status_history} />
      </section>

      <section className="card">
        <h2>Approvals ({approvals.length})</h2>
        {approvals.length === 0 ? (
          <p className="muted">No approvals recorded for this task.</p>
        ) : (
          <JsonView value={approvals} />
        )}
      </section>
    </div>
  );
}
