import { useEffect, useState } from 'react';

export interface MemoryRecordView {
  readonly id: string;
  readonly text: string;
  readonly revision: number;
  readonly updatedAt: string;
}

/**
 * Shared Pi memory panel (task 05.6). Reads and writes only
 * through the authenticated API; no raw store or credential
 * access. Updates are explicit and audited server-side.
 */
export function MemoryPanel({ loader }: { loader: () => Promise<MemoryRecordView[]> }) {
  const [records, setRecords] = useState<MemoryRecordView[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loader()
      .then((rows) => {
        if (!cancelled) setRecords(rows);
      })
      .catch(() => {
        if (!cancelled) setError('Memory unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [loader]);
  if (error) return <section className="memory-panel">{error}</section>;
  return (
    <section className="memory-panel">
      <h2>Memory</h2>
      {records.length === 0 ? (
        <p className="muted">No shared memory records.</p>
      ) : (
        <ul className="memory-list">
          {records.map((record) => (
            <li key={record.id} className="memory-item">
              <strong>{record.id}</strong> (rev {record.revision}): {record.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
