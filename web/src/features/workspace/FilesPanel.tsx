import { useEffect, useState } from 'react';

export interface FileEntryView {
  readonly name: string;
  readonly handle: string;
  readonly kind: 'file' | 'directory';
  readonly sizeBytes: number | null;
}

/**
 * Files panel (task 06.1). Operates only on opaque
 * handles returned by the API — no host paths are ever
 * shown or constructed client-side.
 */
export function FilesPanel({ loader }: { loader: () => Promise<FileEntryView[]> }) {
  const [entries, setEntries] = useState<FileEntryView[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    loader()
      .then((rows) => {
        if (!cancelled) setEntries(rows);
      })
      .catch(() => {
        if (!cancelled) setError('Files unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [loader]);
  if (error) return <section className="files-panel">{error}</section>;
  return (
    <section className="files-panel">
      <h2>Files</h2>
      {entries.length === 0 ? (
        <p className="muted">No files in allowed roots.</p>
      ) : (
        <ul className="file-list">
          {entries.map((entry) => (
            <li key={entry.handle} className="file-item">
              {entry.name} ({entry.kind})
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
