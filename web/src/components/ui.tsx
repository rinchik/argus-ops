import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client.js';
import { copyText } from '../lib/format.js';

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`badge badge-${status}`} data-testid="status-badge">
      {status}
    </span>
  );
}

export function OriginBadge({ origin }: { origin: string }) {
  const label = origin === 'tool' ? 'tool result' : origin === 'model' ? 'model output' : origin;
  return <span className={`badge badge-origin-${origin}`}>{label}</span>;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty" role="status">
      <p className="empty-title">{title}</p>
      {children ? <p className="muted">{children}</p> : null}
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
}: {
  error: Error | ApiError | null;
  onRetry?: () => void;
}) {
  const message = error instanceof Error ? error.message : 'Something went wrong.';
  return (
    <div className="error-box" role="alert">
      <p className="error-title">Failed to load</p>
      <p className="muted">{message}</p>
      {error instanceof ApiError && error.status === 401 ? (
        <p className="muted">
          The API requires a bearer token (ARGUS_API_TOKEN is set). The dashboard is read-only and
          has no login; API access is loopback-only by design.
        </p>
      ) : null}
      {onRetry ? (
        <button type="button" className="btn" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <button
      type="button"
      className="btn btn-small"
      aria-label={label}
      onClick={() => {
        void copyText(text).then((ok) => {
          if (ok) {
            setCopied(true);
            timer.current = setTimeout(() => setCopied(false), 1500);
          }
        });
      }}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function Pagination({
  total,
  limit,
  offset,
  onPage,
}: {
  total: number;
  limit: number;
  offset: number;
  onPage: (offset: number) => void;
}) {
  if (total <= limit) return null;
  const page = Math.floor(offset / limit) + 1;
  const pages = Math.ceil(total / limit);
  return (
    <nav className="pagination" aria-label="Pagination">
      <button
        type="button"
        className="btn btn-small"
        disabled={page <= 1}
        onClick={() => onPage(offset - limit)}
      >
        Previous
      </button>
      <span className="muted">
        Page {page} of {pages} · {total} total
      </span>
      <button
        type="button"
        className="btn btn-small"
        disabled={page >= pages}
        onClick={() => onPage(offset + limit)}
      >
        Next
      </button>
    </nav>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function DetailTable({ children }: { children: ReactNode }) {
  return <dl className="detail-table">{children}</dl>;
}

export function TaskStatusLink({ id }: { id: string }) {
  return (
    <Link to={`/tasks/${id}`} className="mono">
      {id.slice(0, 8)}…
    </Link>
  );
}

export function MonoId({
  value,
  length = 8,
}: {
  value: string | null | undefined;
  length?: number;
}) {
  if (!value) return <span className="muted">—</span>;
  return (
    <span className="mono" title={value}>
      {value.slice(0, length)}
      {value.length > length ? '…' : ''}
    </span>
  );
}
