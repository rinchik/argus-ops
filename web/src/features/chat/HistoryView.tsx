export interface NativeHistoryView {
  readonly ref: string;
  readonly title: string | null;
  readonly messageCount: number | null;
  readonly usage: 'unknown' | { input: number; output: number };
  readonly source: string;
  readonly updatedAt: string;
}

/**
 * Native history projection (task 07.4). Shows on-demand
 * fixture history metadata; unknown usage is labeled as
 * such and never merged into Argus aggregates.
 */
export function HistoryView({ history }: { history: NativeHistoryView }) {
  return (
    <section className="native-history">
      <h2>{history.title ?? 'Native session'}</h2>
      <p>Messages: {history.messageCount ?? 'unknown'}</p>
      <p>
        Usage:{' '}
        {history.usage === 'unknown'
          ? 'unknown'
          : `${history.usage.input}/${history.usage.output} tokens`}
      </p>
      <p className="muted">
        Source: {history.source} · Updated {history.updatedAt}
      </p>
    </section>
  );
}
