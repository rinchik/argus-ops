import { useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import {
  BarChart,
  Card,
  Donut,
  GroupedBarChart,
  HorizontalBars,
  Legend,
  StatCard,
} from '../components/Charts.js';
import { EmptyState, ErrorState, Loading } from '../components/ui.js';
import { formatDurationMs, formatNumber } from '../lib/format.js';

const TASK_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled', 'interrupted'];

export function Analytics() {
  const [days, setDays] = useState(30);
  const { data, loading, error, refresh } = useApi(() => api.analytics(days), [days]);

  const dailyTokens = useMemo(
    () =>
      data
        ? data.daily.map((d) => ({
            label: d.date.slice(5),
            primary: d.inputTokens,
            secondary: d.outputTokens,
          }))
        : [],
    [data],
  );
  const dailyExecutions = useMemo(
    () => (data ? data.daily.map((d) => ({ label: d.date.slice(5), value: d.executions })) : []),
    [data],
  );
  const dailyDurations = useMemo(
    () =>
      data
        ? data.daily.map((d) => ({
            label: d.date.slice(5),
            value: d.avgDurationMs ?? 0,
            display: d.avgDurationMs === null ? '—' : formatDurationMs(d.avgDurationMs),
          }))
        : [],
    [data],
  );

  if (loading && !data) return <Loading label="Loading analytics…" />;
  if (error && !data) return <ErrorState error={error} onRetry={refresh} />;
  if (!data) return <ErrorState error={new Error('No analytics data')} onRetry={refresh} />;

  const totalInput = data.byModel.reduce((sum, m) => sum + m.inputTokens, 0);
  const totalOutput = data.byModel.reduce((sum, m) => sum + m.outputTokens, 0);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Analytics</h1>
        <p className="muted">Computed only from persisted execution records.</p>
      </div>
      <form className="filter-bar" onSubmit={(event) => event.preventDefault()}>
        <label>
          Period
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[7, 14, 30, 90, 365].map((value) => (
              <option key={value} value={value}>
                {value} days
              </option>
            ))}
          </select>
        </label>
      </form>

      <div className="stat-grid">
        <StatCard
          label="Success rate"
          value={
            data.successRate === null ? 'Unavailable' : `${Math.round(data.successRate * 100)}%`
          }
          sub="Completed / terminal tasks"
        />
        <StatCard
          label="Avg duration"
          value={formatDurationMs(data.duration.avgMs)}
          sub={data.duration.count ? `n=${data.duration.count}` : undefined}
        />
        <StatCard label="p95 duration" value={formatDurationMs(data.duration.p95Ms)} />
        <StatCard
          label="Input tokens"
          value={
            totalInput === 0 && data.byModel.length === 0 ? 'Unavailable' : formatNumber(totalInput)
          }
        />
        <StatCard
          label="Output tokens"
          value={
            totalOutput === 0 && data.byModel.length === 0
              ? 'Unavailable'
              : formatNumber(totalOutput)
          }
        />
      </div>

      {data.unavailable.length > 0 ? (
        <p className="muted" role="status">
          Unavailable: {data.unavailable.join(' · ')}
        </p>
      ) : null}

      <div className="grid-2">
        <Card
          title="Input / output tokens over time"
          actions={
            <Legend
              items={[
                { color: 'var(--accent)', label: 'Input' },
                { color: 'var(--accent-2)', label: 'Output' },
              ]}
            />
          }
        >
          <GroupedBarChart data={dailyTokens} title="Tokens per day" />
        </Card>
        <Card title="Executions per day">
          <BarChart data={dailyExecutions} xLabel="date" yLabel="executions" />
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Average execution duration">
          <BarChart data={dailyDurations} xLabel="date" yLabel="duration" />
        </Card>
        <Card title="Success rate">
          <Donut value={data.successRate} label="completed" />
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Tasks by status">
          {TASK_STATUSES.every((s) => !data.byStatus[s]) ? (
            <EmptyState title="No tasks yet." />
          ) : (
            <HorizontalBars
              data={TASK_STATUSES.map((s) => ({ label: s, value: data.byStatus[s] ?? 0 }))}
              valueLabel="tasks"
            />
          )}
        </Card>
        <Card title="Model usage">
          <HorizontalBars
            data={data.byModel.map((m) => ({ label: m.model, value: m.executions }))}
            valueLabel="executions"
          />
        </Card>
      </div>

      <Card title="Tool usage frequency">
        <HorizontalBars
          data={data.toolUsage.map((t) => ({
            label: `${t.tool} (${t.errors} errors)`,
            value: t.starts,
          }))}
          valueLabel="starts"
        />
        {data.toolUsage.length > 0 ? (
          <table className="table">
            <thead>
              <tr>
                <th>Tool</th>
                <th>Starts</th>
                <th>Ends</th>
                <th>Errors</th>
                <th>Avg duration</th>
              </tr>
            </thead>
            <tbody>
              {data.toolUsage.map((t) => (
                <tr key={t.tool}>
                  <td className="mono">{t.tool}</td>
                  <td>{formatNumber(t.starts)}</td>
                  <td>{formatNumber(t.ends)}</td>
                  <td>{formatNumber(t.errors)}</td>
                  <td>{formatDurationMs(t.avgDurationMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </Card>
    </div>
  );
}
