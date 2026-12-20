# ADR-0004: One long-lived Pi RPC process; fresh session per task

- Status: accepted
- Date: 2026-12-20

## Context

Pi runs as `pi --mode rpc --no-session`, speaking JSONL over stdin/stdout.
The brief requires: a fresh Pi session per independent request; explicit
continuation for follow-ups on active tasks; no automatic replay of history;
no full-history injection; configurable idle expiration.

## Decision

- Exactly one Pi child process is spawned at startup and kept alive
  (auto-restart with capped exponential backoff on unexpected exit).
- Every independent task issues a `new_session` command before its prompt, so
  each task gets a fresh model context. The returned session id is stored on
  the task row (`pi_session_id`).
- Follow-ups (`!continue`) are allowed only while the task's session is still
  active in the running Pi process and within the idle TTL
  (`ARGUS_SESSION_IDLE_TTL_MS`, default 30 min); otherwise the adapter reports
  the session expired and the follow-up is refused (not silently replayed).
- Historical tool calls, reasoning, and messages are never re-injected into a
  new session; they exist for audit/inspection only.

## Consequences

- Process reuse avoids Pi's ~1s cold start per task and keeps a single
  restart/recovery surface.
- Because one process serves all tasks, executions serialize even when
  `ARGUS_TASK_CONCURRENCY > 1`; concurrency is a queue-management knob, not a
  throughput multiplier, until multiple Pi processes are introduced (roadmap).
- Session expiry is explicit and reported to the operator rather than
  silently degrading context quality.
