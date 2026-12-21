# ADR-0014: Persistent history is separate from active model context

- Status: accepted
- Date: 2026-12-20
- Note (2026-12-21): bounded same-conversation context injection was
  **accepted in part** by [ADR-0022](ADR-0022-conversation-context-and-media.md)
  (Phase 9, implemented) — fresh-session dispatches now prepend a
  bounded, redacted, kind-filtered history block. The media half of
  ADR-0022 remains proposed. The "never fed back" rule below is
  amended only for that bounded case.

## Context

An orchestration platform tends to conflate "what we remember" with "what the
model sees". Conflating them causes unbounded context growth, cost, and
prompt-injection amplification (old untrusted tool output replayed into new
runs).

## Decision

- The database is the authoritative record of conversations, messages,
  tasks, executions, events, approvals, and status transitions. Nothing is
  automatically deleted.
- The active Pi model context is a separate, intentionally ephemeral concern:
  one fresh session per independent task; continuation only within an active
  session and its idle TTL (`ARGUS_SESSION_IDLE_TTL_MS`).
- Stored history is NEVER fed back into the model automatically — not on
  restart, not on continuation, not as "memory". Retrieval/summarization
  pipelines are future work (docs/roadmap.md).
- When a session expires or the process restarted, continuation is refused
  with an explicit explanation to the operator.

## Consequences

- Predictable context windows and cost; no silent replay of historical tool
  calls.
- Auditability comes from the database and the REST API, not from the model.
