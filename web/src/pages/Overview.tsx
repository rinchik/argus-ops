import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useApi, useLiveSnapshot } from '../hooks/useApi.js';
import { ErrorState, Loading, MonoId, StatusBadge } from '../components/ui.js';
import { Card, StatCard } from '../components/Charts.js';
import {
  formatDurationMs,
  formatNumber,
  formatTime,
  formatUptime,
  relativeTime,
  truncate,
} from '../lib/format.js';

const TERMINAL = ['completed', 'failed', 'cancelled', 'interrupted'];

export function Overview() {
  const { data, loading, error, refresh } = useApi(() => api.overview(), []);
  // Live snapshots refresh active/queue indicators without a full reload.
  const [live, setLive] = useState<Record<string, unknown> | null>(null);
  useLiveSnapshot((snapshot) => {
    if (snapshot && typeof snapshot === 'object' && 'tasks_by_status' in snapshot) {
      setLive(snapshot);
    }
  });

  if (loading && !data) return <Loading label="Loading overview…" />;
  if (error && !data) return <ErrorState error={error} onRetry={refresh} />;
  if (!data) return <ErrorState error={new Error('No overview data')} onRetry={refresh} />;

  const byStatus = (live?.['tasks_by_status'] ?? data.tasks_by_status) as Record<string, number>;
  const activeCount = (byStatus['queued'] ?? 0) + (byStatus['running'] ?? 0);
  const tokenTotal =
    data.tokens.input === null || data.tokens.output === null
      ? null
      : data.tokens.input + data.tokens.output;

  return (
    <div className="page">
      <div className="page-head">
        <h1>Overview</h1>
        <p className="muted">Live state from the persisted store. Nothing here is estimated.</p>
      </div>

      <div className="stat-grid" role="region" aria-label="Key metrics">
        <StatCard label="Uptime" value={formatUptime(data.uptime_seconds)} />
        <StatCard
          label="Active model"
          value={data.pi.model ?? '—'}
          sub={data.pi.provider ?? undefined}
        />
        <StatCard
          label="Active / queued"
          value={formatNumber(activeCount)}
          sub={`${byStatus['running'] ?? 0} running · ${byStatus['queued'] ?? 0} queued`}
        />
        <StatCard
          label="Completed"
          value={formatNumber(byStatus['completed'] ?? 0)}
          sub={`${formatNumber(TERMINAL.reduce((sum, s) => sum + (byStatus[s] ?? 0), 0))} terminal`}
        />
        <StatCard
          label="Failed / cancelled / interrupted"
          value={formatNumber(
            (byStatus['failed'] ?? 0) +
              (byStatus['cancelled'] ?? 0) +
              (byStatus['interrupted'] ?? 0),
          )}
        />
        <StatCard
          label="Avg execution"
          value={formatDurationMs(data.avg_duration_ms)}
          sub="Finished executions only"
        />
        <StatCard
          label="Tokens (in + out)"
          value={tokenTotal === null ? 'Unavailable' : formatNumber(tokenTotal)}
          sub={
            data.tokens.executions_with_usage > 0
              ? `from ${data.tokens.executions_with_usage} execution(s) with usage`
              : 'No usage recorded yet'
          }
        />
        <StatCard
          label="Conversations"
          value={formatNumber(data.total_conversations)}
          sub={`${formatNumber(data.total_messages)} messages`}
        />
      </div>

      <div className="grid-2">
        <Card title="Service status">
          <dl className="detail-table">
            <div className="field">
              <dt>Database</dt>
              <dd>{data.checks.database}</dd>
            </div>
            <div className="field">
              <dt>Pi process</dt>
              <dd>{data.pi.running ? 'running' : 'stopped'}</dd>
            </div>
            <div className="field">
              <dt>Discord</dt>
              <dd>{data.checks.discord}</dd>
            </div>
            <div className="field">
              <dt>Ollama</dt>
              <dd>
                {data.ollama.available
                  ? `available — ${data.ollama.models.length} model(s)${data.ollama.models.length ? `: ${data.ollama.models.join(', ')}` : ''}`
                  : `unavailable${data.ollama.error ? ` (${data.ollama.error})` : ''}`}
              </dd>
            </div>
            <div className="field">
              <dt>Tool allowlist</dt>
              <dd className="mono">{data.pi.tools.join(', ') || '—'}</dd>
            </div>
          </dl>
        </Card>

        <Card title="Tasks by status">
          <ul className="status-list">
            {['queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted'].map(
              (status) => (
                <li key={status}>
                  <Link to={`/tasks?status=${status}`}>
                    <StatusBadge status={status} /> {formatNumber(byStatus[status] ?? 0)}
                  </Link>
                </li>
              ),
            )}
          </ul>
          <p className="muted">Executions: {formatNumber(data.total_executions)} total.</p>
        </Card>
      </div>

      <Card title="Active and queued tasks">
        {data.active_tasks.length === 0 ? (
          <p className="muted">No active or queued tasks.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Status</th>
                <th>Prompt</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {data.active_tasks.map((task) => (
                <tr key={task.id}>
                  <td>
                    <Link to={`/tasks/${task.id}`}>{task.id.slice(0, 8)}…</Link>
                  </td>
                  <td>
                    <StatusBadge status={task.status} />
                  </td>
                  <td>{truncate(task.prompt, 80)}</td>
                  <td>{relativeTime(task.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <div className="grid-2">
        <Card title="Recent tasks">
          {data.recent_tasks.length === 0 ? (
            <p className="muted">No tasks yet.</p>
          ) : (
            <ul className="activity-list">
              {data.recent_tasks.map((task) => (
                <li key={task.id}>
                  <StatusBadge status={task.status} />
                  <Link to={`/tasks/${task.id}`}>{truncate(task.prompt, 64)}</Link>
                  <span className="muted">{formatTime(task.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Recent activity">
          {data.recent_messages.length === 0 ? (
            <p className="muted">No messages yet.</p>
          ) : (
            <ul className="activity-list">
              {data.recent_messages.map((message) => (
                <li key={message.id}>
                  <span className="badge badge-role">{message.role}</span>
                  {message.kind ? <span className="badge">{message.kind}</span> : null}
                  {message.sender_display_name || message.sender_id ? (
                    <span>{message.sender_display_name ?? message.sender_id}</span>
                  ) : null}
                  <span>{truncate(message.content, 72)}</span>
                  <span className="muted">
                    {relativeTime(message.sent_at ?? message.created_at)}
                  </span>
                  {message.task_id ? <MonoId value={message.task_id} /> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
