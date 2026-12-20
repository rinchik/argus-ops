# ADR-0003: FTS5 full-text search with graceful degradation

- Status: accepted
- Date: 2026-12-20

## Context

Operators need to search message history (incident notes, diagnostics). The
brief requires FTS5 "if supported" by the SQLite build.

## Decision

Create an external-content FTS5 index (`messages_fts`) over `messages` with
AFTER INSERT / AFTER DELETE sync triggers, but only when the runtime reports
FTS5 support (probed at startup). Message search uses FTS5 `MATCH` when the
index exists and falls back to case-insensitive `LIKE` otherwise.

## Consequences

- Search works on every supported SQLite build without conditional code paths
  in callers.
- FTS5 indexes content at insert time; delete triggers keep the index
  consistent. Updates are not used by the current schema (messages are
  append-only), so no UPDATE trigger is needed.
