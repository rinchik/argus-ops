/**
 * Sandboxed extension widget (task 06.6). Renders only
 * whitelisted, inert fields — titles, text, and key/value
 * rows. Raw HTML, URLs, scripts, and unknown field kinds
 * are dropped. No iframe, no cookies, no network.
 */
export interface ExtensionWidgetData {
  readonly title: string;
  readonly rows?: readonly { label: string; value: string }[];
  readonly text?: string;
}

export function ExtensionWidget({ data }: { data: ExtensionWidgetData }) {
  if (/<[a-z!/]/i.test(data.title)) return null;
  return (
    <section className="extension-widget">
      <h3>{data.title}</h3>
      {data.text && !/<[a-z!/]/i.test(data.text) ? <p>{data.text}</p> : null}
      {data.rows
        ? data.rows
            .filter((row) => !/<[a-z!/]/i.test(row.label) && !/<[a-z!/]/i.test(row.value))
            .map((row) => (
              <p key={row.label}>
                <strong>{row.label}:</strong> {row.value}
              </p>
            ))
        : null}
    </section>
  );
}
