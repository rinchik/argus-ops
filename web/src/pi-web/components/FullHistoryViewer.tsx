'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchFullSessionHistory,
  fetchSessionHistory,
  historyToSessionData,
  sanitizeHistoryForExport,
  type HistoryDto,
  type HistoryEntryDto,
} from '@/argus-api';
import { MessageView } from './MessageView';
import { useIsMobile } from '@/hooks/useIsMobile';
import type { ToolResultMessage } from '@/lib/types';

const PAGE_LIMIT = 100;

function entryText(entry: HistoryEntryDto): string {
  const parts: string[] = [];
  for (const block of entry.content ?? []) {
    if (block['type'] === 'text' && typeof block['text'] === 'string') parts.push(block['text']);
  }
  if (entry.details) parts.push(entry.details);
  return parts.join(' ');
}

function formatTimestamp(iso: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

interface BranchLeaf {
  id: string;
  timestamp?: string;
}

function leafBranches(history: HistoryDto): BranchLeaf[] {
  const tree = history.treeEntries ?? history.entries;
  const childCount = new Map<string, number>();
  for (const entry of tree) {
    if (entry.parentId) childCount.set(entry.parentId, (childCount.get(entry.parentId) ?? 0) + 1);
  }
  return tree
    .filter((entry) => !childCount.get(entry.id))
    .map((entry) => ({ id: entry.id, timestamp: entry.timestamp }));
}

/**
 * Readable, session-bound full history. Read-only: opening,
 * paging, searching or switching branches never moves Pi's
 * active leaf or touches the draft/chat state underneath.
 * JSON download is a separate explicit action.
 */
export function FullHistoryViewer({
  ref: sessionRef,
  title,
  onClose,
}: {
  ref: string;
  title?: string | null;
  onClose: () => void;
}) {
  const isMobile = useIsMobile();
  const [history, setHistory] = useState<HistoryDto | null>(null);
  const [entries, setEntries] = useState<HistoryEntryDto[]>([]);
  const [leafId, setLeafId] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchState, setSearchState] = useState<{
    query: string;
    matches: { entryId: string; role: string; snippet: string }[];
    /** True when the history walk stopped before the oldest
     *  entry, so matches may be missing. */
    partial?: boolean;
  } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<Element | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    closeRef.current?.focus();
    return () => {
      const previous = previousFocusRef.current;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadBranch = useCallback(
    async (selectedLeaf: string | null) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      setSearchState(null);
      try {
        const page = await fetchSessionHistory(sessionRef, {
          limit: PAGE_LIMIT,
          ...(selectedLeaf ? { leafId: selectedLeaf } : {}),
        });
        if (requestSeqRef.current !== seq) return;
        setHistory(page);
        setEntries([...page.entries]);
        setLeafId(page.leafId ?? selectedLeaf);
        setHasMore(page.hasMore);
      } catch (err) {
        if (requestSeqRef.current !== seq) return;
        setError(err instanceof Error ? err.message : 'History failed to load');
      } finally {
        if (requestSeqRef.current === seq) setLoading(false);
      }
    },
    [sessionRef],
  );

  useEffect(() => {
    void loadBranch(null);
  }, [loadBranch]);

  const loadOlder = useCallback(async () => {
    const first = entries[0];
    if (!first || !hasMore || loadingOlder) return;
    const seq = ++requestSeqRef.current;
    const container = scrollRef.current;
    const previousHeight = container?.scrollHeight ?? 0;
    setLoadingOlder(true);
    try {
      const page = await fetchSessionHistory(sessionRef, {
        limit: PAGE_LIMIT,
        before: first.id,
        ...(leafId ? { leafId } : {}),
      });
      if (requestSeqRef.current !== seq) return;
      if (page.entries.length === 0) {
        setHasMore(false);
        return;
      }
      setEntries((current) => [...page.entries, ...current]);
      setHasMore(page.hasMore);
      // Keep the previously visible message in place after prepending.
      if (container) container.scrollTop += container.scrollHeight - previousHeight;
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : 'Older history failed to load');
    } finally {
      if (requestSeqRef.current === seq) setLoadingOlder(false);
    }
  }, [entries, hasMore, leafId, loadingOlder, sessionRef]);

  const runSearch = useCallback(async () => {
    const query = searchQuery.trim();
    if (query.length < 2) return;
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const full = await fetchFullSessionHistory(sessionRef, {
        ...(leafId ? { leafId } : {}),
      });
      if (requestSeqRef.current !== seq) return;
      const needle = query.toLowerCase();
      const matches = full.entries.flatMap((entry) => {
        const text = entryText(entry);
        const index = text.toLowerCase().indexOf(needle);
        if (index < 0) return [];
        return [
          {
            entryId: entry.id,
            role: entry.role ?? entry.type,
            snippet: text.slice(Math.max(0, index - 40), index + query.length + 60),
          },
        ];
      });
      setHistory(full);
      setEntries([...full.entries]);
      setHasMore(full.hasMore);
      setSearchState({ query, matches, ...(full.hasMore ? { partial: true } : {}) });
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      setError(err instanceof Error ? err.message : 'History search failed');
    } finally {
      if (requestSeqRef.current === seq) setLoading(false);
    }
  }, [leafId, searchQuery, sessionRef]);

  const jumpTo = useCallback((entryId: string) => {
    document
      .getElementById(`full-history-entry-${entryId}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const downloadJson = useCallback(async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const full = await fetchFullSessionHistory(sessionRef, {
        ...(leafId ? { leafId } : {}),
      });
      if (full.hasMore) {
        // Never download a partial history as if it were complete.
        setError('History is incomplete — download cancelled instead of saving a partial file.');
        return;
      }
      const sanitized = sanitizeHistoryForExport(full);
      const blob = new Blob([JSON.stringify(sanitized, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `argus-history-${sessionRef}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'History download failed');
    } finally {
      setDownloading(false);
    }
  }, [downloading, leafId, sessionRef]);

  const branches = useMemo(() => (history ? leafBranches(history) : []), [history]);
  const sessionData = useMemo(
    () =>
      history
        ? historyToSessionData(sessionRef, {
            ...history,
            entries,
            hasMore,
          })
        : null,
    [entries, hasMore, history, sessionRef],
  );

  const toolResults = useMemo(() => {
    const map = new Map<string, ToolResultMessage>();
    for (const message of sessionData?.context.messages ?? []) {
      if (message.role === 'toolResult') {
        map.set((message as ToolResultMessage).toolCallId, message as ToolResultMessage);
      }
    }
    return map;
  }, [sessionData]);

  const messageByEntryId = useMemo(() => {
    const map = new Map<string, NonNullable<typeof sessionData>['context']['messages'][number]>();
    if (!sessionData) return map;
    sessionData.context.entryIds.forEach((entryId, index) => {
      const message = sessionData.context.messages[index];
      if (message) map.set(entryId, message);
    });
    return map;
  }, [sessionData]);

  const controls = (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center',
        padding: '10px 12px',
        borderBottom: '1px solid var(--border)',
      }}
    >
      {branches.length > 1 && (
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13 }}>
          Branch
          <select
            aria-label="History branch"
            value={leafId ?? ''}
            onChange={(event) => void loadBranch(event.target.value || null)}
            style={{ padding: '4px 6px', maxWidth: 220 }}
          >
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.id === leafId ? 'Current branch' : `Branch ${branch.id.slice(0, 8)}`}
                {branch.timestamp ? ` · ${formatTimestamp(branch.timestamp) ?? ''}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void runSearch();
        }}
        style={{ display: 'flex', gap: 6, flex: '1 1 200px' }}
      >
        <input
          type="search"
          aria-label="Search full history"
          placeholder="Search this session…"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          style={{ flex: 1, padding: '6px 8px', minWidth: 0 }}
        />
        <button type="submit" disabled={searchQuery.trim().length < 2}>
          Search
        </button>
      </form>
      <button type="button" onClick={() => void downloadJson()} disabled={downloading}>
        {downloading ? 'Preparing…' : `Download JSON${leafId ? ' (current branch)' : ''}`}
      </button>
      <button ref={closeRef} type="button" onClick={onClose} aria-label="Close full history">
        Close
      </button>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title ? `Full history: ${title}` : 'Full history'}
      data-testid="full-history-viewer"
      style={{
        position: 'fixed',
        zIndex: 900,
        top: 0,
        bottom: 0,
        ...(isMobile ? { left: 0, right: 0 } : { right: 0, width: 'min(760px, 94vw)' }),
        background: 'var(--bg-panel)',
        borderLeft: isMobile ? undefined : '1px solid var(--border)',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: isMobile ? undefined : '-8px 0 24px rgba(0,0,0,0.25)',
      }}
    >
      <div
        style={{
          padding: '12px 16px',
          borderBottom: '1px solid var(--border)',
          display: 'flex',
          gap: 8,
          alignItems: 'baseline',
        }}
      >
        <h2 style={{ margin: 0, fontSize: 16 }}>Full history</h2>
        {title && <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>{title}</span>}
        <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--text-muted)' }}>
          Read-only · {entries.length} loaded{hasMore ? ' · more available' : ''}
        </span>
      </div>
      {controls}
      {searchState && (
        <div
          aria-live="polite"
          style={{ padding: '8px 12px', borderBottom: '1px solid var(--border)', fontSize: 13 }}
        >
          {searchState.matches.length === 0
            ? `No matches for “${searchState.query}” in this branch.`
            : `${searchState.matches.length} match${searchState.matches.length === 1 ? '' : 'es'} for “${searchState.query}”`}
          {searchState.partial
            ? ' · Search incomplete — older history could not be loaded, so results may be missing.'
            : ''}
          {searchState.matches.length > 50
            ? ` · Showing first 50 of ${searchState.matches.length} matches.`
            : ''}
          <ul
            style={{
              margin: '8px 0 0',
              padding: 0,
              listStyle: 'none',
              maxHeight: 160,
              overflow: 'auto',
            }}
          >
            {searchState.matches.slice(0, 50).map((match) => (
              <li key={match.entryId}>
                <button
                  type="button"
                  onClick={() => jumpTo(match.entryId)}
                  style={{
                    textAlign: 'left',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    padding: '4px 0',
                  }}
                >
                  <strong>{match.role}</strong> · {match.snippet}
                </button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => void loadBranch(leafId)}>
            Clear search
          </button>
        </div>
      )}
      {error && (
        <div role="alert" style={{ padding: '10px 12px', color: '#dc2626', fontSize: 13 }}>
          {error}{' '}
          <button type="button" onClick={() => void loadBranch(leafId)}>
            Retry
          </button>
        </div>
      )}
      <div ref={scrollRef} style={{ flex: 1, overflow: 'auto', padding: '8px 12px' }}>
        {hasMore && (
          <button
            type="button"
            onClick={() => void loadOlder()}
            disabled={loadingOlder}
            style={{ display: 'block', margin: '0 auto 12px', padding: '6px 12px' }}
          >
            {loadingOlder ? 'Loading older…' : 'Load older messages'}
          </button>
        )}
        {loading && !history && <p>Loading history…</p>}
        {!loading && !error && entries.length === 0 && <p>No history entries in this branch.</p>}
        {entries.map((entry) => {
          if (entry.type === 'compaction' || entry.type === 'branch_summary') {
            return (
              <div
                key={`boundary-${entry.id}`}
                id={`full-history-entry-${entry.id}`}
                data-testid="history-compaction-boundary"
                style={{
                  margin: '12px 0',
                  padding: '10px 12px',
                  border: '1px dashed var(--border)',
                  borderRadius: 8,
                  fontSize: 13,
                }}
              >
                <strong>
                  {entry.type === 'compaction' ? 'Compaction boundary' : 'Branch summary'}
                </strong>
                {entry.timestamp ? ` · ${formatTimestamp(entry.timestamp)}` : ''}
                {entry.details ? (
                  <pre style={{ whiteSpace: 'pre-wrap', margin: '8px 0 0' }}>{entry.details}</pre>
                ) : null}
              </div>
            );
          }
          const message = messageByEntryId.get(entry.id);
          if (!message) return null;
          return (
            <div key={entry.id} id={`full-history-entry-${entry.id}`}>
              {entry.timestamp && (
                <div style={{ fontSize: 11, color: 'var(--text-dim)', padding: '6px 0 0' }}>
                  {entry.role ?? entry.type} · {formatTimestamp(entry.timestamp)}
                </div>
              )}
              <MessageView
                message={message}
                toolResults={toolResults}
                entryId={entry.id}
                sessionId={sessionRef}
                showTimestamp={false}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
