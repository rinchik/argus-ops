import { useState } from 'react';
import type { TimelineEntry } from '../lib/timeline.js';
import { formatDurationMs, formatTime } from '../lib/format.js';
import { JsonView } from './JsonView.js';
import { MarkdownView } from './MarkdownView.js';
import { CopyButton, OriginBadge } from './ui.js';

function EntryDetail({ entry }: { entry: TimelineEntry }) {
  if (entry.kind === 'tool-call' && entry.payload['assistantMessageEvent']) {
    const call = (entry.payload['assistantMessageEvent'] as Record<string, unknown>)['toolCall'];
    if (call) return <JsonView value={call} maxHeight={180} />;
  }
  if (entry.kind === 'tool-start' && entry.payload['args'] !== undefined) {
    return <JsonView value={entry.payload['args']} maxHeight={180} />;
  }
  return <JsonView value={entry.payload} maxHeight={260} />;
}

export function TimelineEntryRow({ entry }: { entry: TimelineEntry }) {
  const [expanded, setExpanded] = useState(!entry.collapsedByDefault);
  const showText =
    entry.kind === 'assistant' ||
    entry.kind === 'reasoning' ||
    entry.kind === 'user' ||
    entry.kind === 'tool-end' ||
    entry.kind === 'error';
  return (
    <li className={`timeline-entry kind-${entry.kind}`}>
      <button
        type="button"
        className="timeline-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="timeline-marker" aria-hidden="true" />
        <span className="timeline-title">{entry.title}</span>
        <OriginBadge origin={entry.origin} />
        {entry.durationMs !== undefined ? (
          <span className="muted">{formatDurationMs(entry.durationMs)}</span>
        ) : null}
        <span className="muted mono">#{entry.seq}</span>
        <time className="muted">{formatTime(entry.at)}</time>
        <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
      </button>
      {expanded ? (
        <div className="timeline-body">
          {entry.note ? <p className="timeline-note">{entry.note}</p> : null}
          {showText && entry.text ? (
            entry.kind === 'assistant' || entry.kind === 'user' ? (
              <MarkdownView content={entry.text} />
            ) : (
              <pre className="text-block" tabIndex={0}>
                {entry.text}
              </pre>
            )
          ) : null}
          {entry.kind === 'tool-end' && entry.isError ? (
            <p className="error-text">Tool execution reported an error.</p>
          ) : null}
          <div className="timeline-actions">
            <button type="button" className="btn btn-small" onClick={() => setExpanded(false)}>
              Collapse
            </button>
            <CopyButton text={JSON.stringify(entry.payload, null, 2)} label="Copy event JSON" />
            <EntryDetail entry={entry} />
          </div>
        </div>
      ) : null}
    </li>
  );
}

export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  if (entries.length === 0) {
    return <p className="muted">No execution events recorded for this execution.</p>;
  }
  return (
    <ol className="timeline">
      {entries.map((entry) => (
        <TimelineEntryRow key={entry.id} entry={entry} />
      ))}
    </ol>
  );
}
