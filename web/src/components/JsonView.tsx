import { useMemo } from 'react';
import { CopyButton } from './ui.js';

/** Syntax-highlighted structured JSON. Rendered as text nodes only — never
 *  injected as HTML, so stored payloads cannot execute markup. */
export function highlightJson(json: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern =
    /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = pattern.exec(json)) !== null) {
    if (match.index > last) nodes.push(json.slice(last, match.index));
    const cls =
      match[1] !== undefined
        ? match[2] !== undefined
          ? 'tok-key'
          : 'tok-string'
        : match[3] !== undefined
          ? 'tok-number'
          : 'tok-literal';
    nodes.push(
      <span key={index++} className={cls}>
        {match[0]}
      </span>,
    );
    last = match.index + match[0].length;
  }
  if (last < json.length) nodes.push(json.slice(last));
  return nodes;
}

export function JsonView({ value, maxHeight = 320 }: { value: unknown; maxHeight?: number }) {
  const json = useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return String(value);
    }
  }, [value]);
  return (
    <div className="json-view">
      <div className="json-actions">
        <CopyButton text={json} label="Copy JSON" />
      </div>
      <pre style={{ maxHeight }} tabIndex={0} aria-label="Structured JSON">
        <code>{highlightJson(json)}</code>
      </pre>
    </div>
  );
}
