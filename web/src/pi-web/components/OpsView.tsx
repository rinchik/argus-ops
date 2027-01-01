import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { argusFetch } from '@/argus-api';
import { useI18n } from '@/hooks/useI18n';

interface OverviewDto {
  uptime_seconds: number;
  tasks_by_status: Record<string, number>;
  total_tasks: number;
  total_executions: number;
  total_conversations: number;
  total_messages: number;
  tokens: { input: number | null; output: number | null };
  avg_duration_ms: number | null;
  recent_tasks: { id: string; status: string; prompt: string; model: string | null }[];
}

interface TasksPage {
  items: { id: string; status: string; prompt: string; model: string | null; created_at: string }[];
}

/** Argus operational statistics inside the workspace shell,
 *  backed by the same /v1 overview and tasks endpoints as the
 *  legacy operations pages. */
export function OpsView() {
  const { t } = useI18n();
  const [overview, setOverview] = useState<OverviewDto | null>(null);
  const [tasks, setTasks] = useState<TasksPage['items']>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [ov, page] = await Promise.all([
        argusFetch<OverviewDto>('/v1/overview'),
        argusFetch<TasksPage>('/v1/tasks?limit=10'),
      ]);
      setOverview(ov);
      setTasks(page.items ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!overview) {
    // Navigation and Refresh stay available on partial/total
    // failure instead of hiding behind a bare error string.
    return (
      <div style={{ padding: 16, overflowY: 'auto', height: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ marginTop: 0 }}>{t('ops.title')}</h2>
          <button type="button" onClick={() => void load()}>
            {t('ops.refresh')}
          </button>
        </div>
        <nav
          aria-label="Operations pages"
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}
        >
          {[
            ['/overview', 'Overview'],
            ['/tasks', 'Tasks'],
            ['/conversations', 'Conversations'],
            ['/executions', 'Executions'],
            ['/audit', 'Audit'],
            ['/analytics', 'Analytics'],
            ['/resources', 'Resources'],
          ].map(([href, label]) => (
            <Link key={href} to={href}>
              {label}
            </Link>
          ))}
        </nav>
        {error ? (
          <p role="alert" style={{ color: 'var(--error, red)' }}>
            {t('ops.unavailable')}: {error}
          </p>
        ) : (
          <p>…</p>
        )}
      </div>
    );
  }
  return (
    <div style={{ padding: 16, overflowY: 'auto', height: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ marginTop: 0 }}>{t('ops.title')}</h2>
        <button type="button" onClick={() => void load()}>
          {t('ops.refresh')}
        </button>
      </div>
      <nav
        aria-label="Operations pages"
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}
      >
        {[
          ['/overview', 'Overview'],
          ['/tasks', 'Tasks'],
          ['/conversations', 'Conversations'],
          ['/executions', 'Executions'],
          ['/audit', 'Audit'],
          ['/analytics', 'Analytics'],
          ['/resources', 'Resources'],
        ].map(([href, label]) => (
          <Link key={href} to={href}>
            {label}
          </Link>
        ))}
      </nav>
      {error && (
        <p role="alert" style={{ color: 'var(--error, red)' }}>
          {t('ops.unavailable')}: {error} — showing last good data.
        </p>
      )}
      <p>
        Uptime {overview.uptime_seconds}s · Tasks {overview.total_tasks} · Executions{' '}
        {overview.total_executions} · Conversations {overview.total_conversations} · Messages{' '}
        {overview.total_messages}
      </p>
      <p>
        Tokens in {overview.tokens.input ?? '—'} / out {overview.tokens.output ?? '—'} · Avg
        duration {overview.avg_duration_ms ?? '—'} ms
      </p>
      <h3>{t('ops.tasksByStatus')}</h3>
      <pre style={{ whiteSpace: 'pre-wrap' }}>
        {Object.entries(overview.tasks_by_status)
          .map(([status, count]) => `${status}: ${count}`)
          .join('\n') || '—'}
      </pre>
      <h3>{t('ops.recentTasks')}</h3>
      <ul>
        {tasks.map((task) => (
          <li key={task.id}>
            <strong>{task.status}</strong> {task.model ?? ''} — {task.prompt.slice(0, 120)}
          </li>
        ))}
      </ul>
    </div>
  );
}
