import { useCallback, useEffect, useRef, useState } from 'react';
import { argusFetch } from '@/argus-api';

interface MemoryRecord {
  id: string;
  text: string;
  revision: number;
  updatedAt: string;
}

/** Shared Pi memory, read through the worker-backed
 *  /v1/native-memory API. Updates are explicit, named API
 *  calls; the browser never touches the raw store. */
export function MemoryView() {
  const [records, setRecords] = useState<MemoryRecord[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string; fullText: string } | null>(
    null,
  );

  const loadSeqRef = useRef(0);
  const load = useCallback(async (q: string) => {
    // Out-of-order responses must not resurrect a stale query's
    // results over the latest search.
    const seq = ++loadSeqRef.current;
    setError(null);
    try {
      const data = await argusFetch<{ records: MemoryRecord[] }>(
        `/v1/native-memory${q ? `?q=${encodeURIComponent(q)}` : ''}`,
      );
      if (loadSeqRef.current !== seq) return;
      setRecords(data.records ?? []);
    } catch (e) {
      if (loadSeqRef.current !== seq) return;
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  const save = async () => {
    if (!editing) return;
    try {
      await argusFetch('/v1/native-memory/update', {
        method: 'POST',
        body: JSON.stringify({ id: editing.id, text: editing.text }),
      });
      setEditing(null);
      await load(query);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Open the editor from a fresh full-record fetch: the
   *  list only carries excerpts, and updates are append-only
   *  (P.4d). */
  const openEditor = async (id: string) => {
    try {
      const data = await argusFetch<{ record: MemoryRecord }>(
        `/v1/native-memory/${encodeURIComponent(id)}`,
      );
      // Append semantics: the draft starts empty; the full
      // record is shown read-only so nothing is duplicated.
      setEditing({ id: data.record.id, text: '', fullText: data.record.text });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div style={{ padding: '12px 16px', maxWidth: 560 }}>
      <h2 style={{ marginTop: 0 }}>Memory</h2>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void load(query);
          }}
          placeholder="Search memory…"
          aria-label="Search memory"
          style={{ flex: 1 }}
        />
        <button type="button" onClick={() => void load(query)}>
          Search
        </button>
      </div>
      {error && <p style={{ color: 'var(--error, red)' }}>{error}</p>}
      {editing ? (
        <div>
          <p style={{ opacity: 0.7, marginTop: 0 }}>
            Appending to <strong>{editing.id}</strong>. Existing entries are preserved; the new
            entry is added below them.
          </p>
          <details style={{ marginBottom: 8 }}>
            <summary>Current record ({editing.fullText.length} chars)</summary>
            <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' }}>
              {editing.fullText}
            </pre>
          </details>
          <textarea
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            rows={6}
            style={{ width: '100%' }}
            aria-label="Memory record text"
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => void save()}>
              Save
            </button>
            <button type="button" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {records.map((record) => (
            <li
              key={record.id}
              style={{ padding: '8px 0', borderBottom: '1px solid var(--border)' }}
            >
              <strong>{record.id}</strong>{' '}
              <span style={{ opacity: 0.7 }}>rev {record.revision}</span>
              <div style={{ whiteSpace: 'pre-wrap' }}>{record.text}</div>
              <button type="button" onClick={() => void openEditor(record.id)}>
                Append
              </button>
            </li>
          ))}
          {records.length === 0 && <li style={{ opacity: 0.7 }}>No shared memory records.</li>}
        </ul>
      )}
    </div>
  );
}
