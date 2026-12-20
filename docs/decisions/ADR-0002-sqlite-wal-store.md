# ADR-0002: SQLite (better-sqlite3, WAL) as the authoritative store

- Status: accepted
- Date: 2026-12-20

## Context

Argus Ops must durably persist conversations, tasks, executions, RPC events,
status transitions, approvals, and messages with no external database service
(the host has no Postgres/Redis requirement, and adding one would violate the
"avoid unnecessary dependencies" constraint).

## Decision

Use embedded SQLite via `better-sqlite3` in WAL mode:

- WAL journal mode for concurrent readers with a single writer.
- `foreign_keys = ON`, `busy_timeout` set, synchronous mode `NORMAL`
  (durable across process crashes; acceptable loss window only on OS/power
  loss, which WAL + NORMAL bounds).
- Synchronous driver: the app is single-process and task concurrency defaults
  to 1, so blocking writes are predictable and eliminate a class of
  concurrency bugs.
- Ordered, versioned, transactional migrations (`schema_migrations` table);
  each migration + version marker runs in one transaction.

## Consequences

- One file (`argus.db`) is the entire operational state; backups are a volume
  copy or `VACUUM INTO`.
- FTS5 is available in the bundled SQLite build and is feature-detected at
  startup (triggers are only created when available; search degrades to
  `LIKE`). See ADR-0003.
- Scaling beyond a single host would require a different store; that is out
  of scope for the baseline (docs/roadmap.md).
