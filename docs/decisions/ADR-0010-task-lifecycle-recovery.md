# ADR-0010: Durable task lifecycle with interrupted recovery; no auto-replay

- Status: accepted
- Date: 2026-12-20

## Context

Tasks must survive process restarts with auditable state, and the brief
forbids automatically replaying potentially destructive maintenance actions
after an unexpected termination.

## Decision

- Task states: `queued → running → completed | failed | cancelled |
  interrupted`. Every transition is recorded in `task_status_history`.
- On startup, `recoverAfterRestart()` runs in one transaction:
  tasks left `running` become `interrupted` (never auto-replayed), and tasks
  left `queued` are re-enqueued. The outcome is logged.
- Cancelling a queued task removes it from the queue and marks it
  `cancelled`; cancelling a running task issues Pi `abort` and finalizes the
  execution as `cancelled`.
- Graceful shutdown aborts the active execution and gives it a bounded window
  (10s) to finalize durably as `interrupted`.
- Interrupted tasks are NOT retried automatically; an operator must submit a
  new task (or explicitly continue) — the safe default for maintenance
  actions whose effects are unknown.

## Consequences

- After a crash, the database always tells the truth about what was running.
- Operators may see `interrupted` tasks after upgrades; this is by design.