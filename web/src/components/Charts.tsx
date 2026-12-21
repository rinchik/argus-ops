import type { ReactNode } from 'react';
import { formatNumber } from '../lib/format.js';

/** Hand-rolled SVG charts — no chart dependency, values from persisted data only. */

export function Card({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="card">
      <header className="card-header">
        <h2>{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

export function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub ? <span className="stat-sub">{sub}</span> : null}
    </div>
  );
}

export function BarChart({
  data,
  xLabel,
  yLabel,
  color = 'var(--accent)',
}: {
  data: { label: string; value: number; display?: string }[];
  xLabel: string;
  yLabel: string;
  color?: string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const width = 560;
  const height = 180;
  const padLeft = 44;
  const padBottom = 26;
  const chartW = width - padLeft - 8;
  const chartH = height - padBottom - 8;
  const slot = data.length ? chartW / data.length : chartW;
  const barW = Math.max(6, Math.min(36, slot * 0.6));
  if (data.every((d) => d.value === 0)) {
    return <p className="muted">No data for this period.</p>;
  }
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="chart"
      role="img"
      aria-label={`${yLabel} by ${xLabel}`}
    >
      {[0, 0.5, 1].map((fraction) => {
        const y = padBottom + 4 + chartH * (1 - fraction);
        return (
          <g key={fraction}>
            <line x1={padLeft} x2={width - 8} y1={y} y2={y} className="grid-line" />
            <text x={padLeft - 6} y={y + 4} textAnchor="end" className="axis-label">
              {formatNumber(Math.round(max * fraction))}
            </text>
          </g>
        );
      })}
      {data.map((point, index) => {
        const barH = (point.value / max) * chartH;
        const x = padLeft + slot * index + (slot - barW) / 2;
        const y = padBottom + 4 + chartH - barH;
        return (
          <g key={`${point.label}-${index}`}>
            <rect x={x} y={y} width={barW} height={barH} fill={color} rx={2}>
              <title>
                {point.label}: {point.display ?? formatNumber(point.value)} {yLabel}
              </title>
            </rect>
            <text x={x + barW / 2} y={height - 8} textAnchor="middle" className="axis-label">
              {point.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function GroupedBarChart({
  data,
  title,
}: {
  data: { label: string; primary: number; secondary: number }[];
  title: string;
}) {
  const max = Math.max(1, ...data.flatMap((d) => [d.primary, d.secondary]));
  const width = 560;
  const height = 180;
  const padLeft = 44;
  const padBottom = 26;
  const chartW = width - padLeft - 8;
  const chartH = height - padBottom - 8;
  const slot = data.length ? chartW / data.length : chartW;
  const barW = Math.max(5, Math.min(16, slot * 0.3));
  if (data.every((d) => d.primary === 0 && d.secondary === 0)) {
    return <p className="muted">No token usage recorded for this period.</p>;
  }
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="chart" role="img" aria-label={title}>
      {[0, 0.5, 1].map((fraction) => {
        const y = padBottom + 4 + chartH * (1 - fraction);
        return (
          <g key={fraction}>
            <line x1={padLeft} x2={width - 8} y1={y} y2={y} className="grid-line" />
            <text x={padLeft - 6} y={y + 4} textAnchor="end" className="axis-label">
              {formatNumber(Math.round(max * fraction))}
            </text>
          </g>
        );
      })}
      {data.map((point, index) => {
        const cx = padLeft + slot * index + slot / 2;
        const h1 = (point.primary / max) * chartH;
        const h2 = (point.secondary / max) * chartH;
        return (
          <g key={`${point.label}-${index}`}>
            <rect
              x={cx - barW - 1}
              y={padBottom + 4 + chartH - h1}
              width={barW}
              height={h1}
              fill="var(--accent)"
              rx={2}
            >
              <title>
                {point.label} input: {formatNumber(point.primary)}
              </title>
            </rect>
            <rect
              x={cx + 1}
              y={padBottom + 4 + chartH - h2}
              width={barW}
              height={h2}
              fill="var(--accent-2)"
              rx={2}
            >
              <title>
                {point.label} output: {formatNumber(point.secondary)}
              </title>
            </rect>
            <text x={cx} y={height - 8} textAnchor="middle" className="axis-label">
              {point.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function Donut({ value, label }: { value: number | null; label: string }) {
  if (value === null) return <p className="muted">No finished tasks yet.</p>;
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.min(1, Math.max(0, value)));
  return (
    <div className="donut-wrap">
      <svg
        viewBox="0 0 140 140"
        className="donut"
        role="img"
        aria-label={`${label}: ${Math.round(value * 100)} percent`}
      >
        <circle cx="70" cy="70" r={radius} className="donut-track" />
        <circle
          cx="70"
          cy="70"
          r={radius}
          className="donut-value"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform="rotate(-90 70 70)"
        />
        <text x="70" y="68" textAnchor="middle" className="donut-percent">
          {Math.round(value * 100)}%
        </text>
        <text x="70" y="86" textAnchor="middle" className="axis-label">
          {label}
        </text>
      </svg>
    </div>
  );
}

export function HorizontalBars({
  data,
  valueLabel,
}: {
  data: { label: string; value: number }[];
  valueLabel: string;
}) {
  if (data.length === 0) return <p className="muted">No data.</p>;
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="hbar-list">
      {data.map((item) => (
        <li key={item.label}>
          <span className="hbar-label" title={item.label}>
            {item.label}
          </span>
          <span className="hbar-track">
            <span className="hbar-fill" style={{ width: `${(item.value / max) * 100}%` }} />
          </span>
          <span className="hbar-value">
            {formatNumber(item.value)} <span className="muted">{valueLabel}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Legend({ items }: { items: { color: string; label: string }[] }) {
  return (
    <ul className="legend">
      {items.map((item) => (
        <li key={item.label}>
          <span className="swatch" style={{ background: item.color }} aria-hidden="true" />
          {item.label}
        </li>
      ))}
    </ul>
  );
}
