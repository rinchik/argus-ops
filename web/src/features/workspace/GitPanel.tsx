import { useEffect, useState } from 'react';

/**
 * Git panel (task 06.4). Shows status and branches for a
 * chosen repository; mutations are named API calls that
 * require worker-side approval.
 */
export function GitPanel({
  loader,
}: {
  loader: () => Promise<{ status: string; branches: string }>;
}) {
  const [data, setData] = useState<{ status: string; branches: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loader()
      .then((rows) => {
        if (!cancelled) setData(rows);
      })
      .catch(() => {
        if (!cancelled) setError('Git information unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [loader]);
  if (error) return <section className="git-panel">{error}</section>;
  if (!data) return <section className="git-panel">Loading git…</section>;
  return (
    <section className="git-panel">
      <h2>Git</h2>
      <h3>Status</h3>
      <pre>{data.status}</pre>
      <h3>Branches</h3>
      <pre>{data.branches}</pre>
    </section>
  );
}
