import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { buildTimeline } from '../lib/timeline.js';
import {
  CopyButton,
  DetailTable,
  ErrorState,
  Field,
  Loading,
  StatusBadge,
} from '../components/ui.js';
import { JsonView } from '../components/JsonView.js';
import { MarkdownView } from '../components/MarkdownView.js';
import { Timeline } from '../components/Timeline.js';
import { formatDateTime, formatDurationMs, formatNumber } from '../lib/format.js';
import type { ExecutionEvent } from '../api/types.js';

export function ExecutionDetail() {
  const { id = '' } = useParams();
  const { data, loading, error, refresh } = useApi(() => api.execution(id), [id]);
  const [events, setEvents] = useState<ExecutionEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [eventsError, setEventsError] = useState<Error | null>(null);
  const [view, setView] = useState<'timeline' | 'json'>('timeline');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const loadEvents = async (): Promise<void> => {
    try {
      const page = await api.executionEvents(id, { limit: 200, offset: 0 });
      setEvents(page.items);
      setEventsError(null);
    } catch (err) {
      setEventsError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setEventsLoading(false);
    }
  };

  useEffect(() => {
    void loadEvents();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!autoRefresh || !data || data.execution.status !== 'running') return;
    const timer = setInterval(() => void loadEvents(), 3000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, data?.execution.status, id]);

  if (loading) return <Loading label="Loading execution…" />;
  if (error || !data) return <ErrorState error={error} onRetry={refresh} />;

  const { execution, task, conversation } = data;
  const timeline = buildTimeline(events);
  const duration =
    execution.duration_ms ??
    (execution.started_at && execution.finished_at
      ? new Date(execution.finished_at).getTime() - new Date(execution.started_at).getTime()
      : null);

  return (
    <div className="page">
      <p>
        <Link to={`/tasks/${task.id}`}>← Task {task.id.slice(0, 8)}…</Link>
      </p>
      <div className="page-head">
        <h1>
          Execution <span className="mono">{execution.id}</span>
        </h1>
        <StatusBadge status={execution.status} />
        {execution.status === 'running' ? (
          <label className="toggle">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />{' '}
            Live refresh
          </label>
        ) : null}
      </div>

      <section className="card">
        <h2>Original prompt</h2>
        <div className="row-actions">
          <CopyButton text={task.prompt} />
        </div>
        <MarkdownView content={task.prompt} />
      </section>

      <section className="card">
        <h2>Details</h2>
        <DetailTable>
          <Field label="Task">
            <Link to={`/tasks/${task.id}`}>{task.id}</Link>
          </Field>
          <Field label="Execution">{execution.id}</Field>
          <Field label="Pi session">{execution.pi_session_id ?? '—'}</Field>
          <Field label="Model / provider">{execution.model ?? '—'}</Field>
          <Field label="Conversation">
            {conversation ? (
              <Link to={`/conversations/${conversation.id}`}>{conversation.id}</Link>
            ) : (
              '—'
            )}
          </Field>
          <Field label="Started">{formatDateTime(execution.started_at)}</Field>
          <Field label="Finished">{formatDateTime(execution.finished_at)}</Field>
          <Field label="Duration">{formatDurationMs(duration)}</Field>
          <Field label="Tokens">
            in {formatNumber(execution.input_tokens)} · out {formatNumber(execution.output_tokens)}{' '}
            · cache read {formatNumber(execution.cache_read_tokens)} · cache write{' '}
            {formatNumber(execution.cache_write_tokens)}
          </Field>
          <Field label="Recorded events">{data.event_count}</Field>
        </DetailTable>
        {execution.error ? <p className="error-text">{execution.error}</p> : null}
      </section>

      {task.result ? (
        <section className="card">
          <h2>Final assistant response</h2>
          <div className="row-actions">
            <CopyButton text={task.result} />
          </div>
          <MarkdownView content={task.result} />
        </section>
      ) : null}

      <section className="card">
        <div className="card-header">
          <h2>Execution timeline</h2>
          <div role="tablist" aria-label="Execution view" className="segmented">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'timeline'}
              className={view === 'timeline' ? 'active' : ''}
              onClick={() => setView('timeline')}
            >
              Timeline
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'json'}
              className={view === 'json' ? 'active' : ''}
              onClick={() => setView('json')}
            >
              Raw JSON
            </button>
          </div>
        </div>
        <p className="muted">
          Streamed deltas are coalesced into complete messages. <strong>Model output</strong> is
          model-generated text; <strong>tool results</strong> are actual tool execution results.
          Reasoning is collapsed by default. Raw events remain available below.
        </p>
        {eventsLoading ? <Loading label="Loading events…" /> : null}
        {eventsError ? <ErrorState error={eventsError} onRetry={() => void loadEvents()} /> : null}
        {!eventsLoading && !eventsError && view === 'timeline' ? (
          <Timeline entries={timeline} />
        ) : null}
        {!eventsLoading && !eventsError && view === 'json' ? (
          <JsonView value={events} maxHeight={640} />
        ) : null}
      </section>
    </div>
  );
}
