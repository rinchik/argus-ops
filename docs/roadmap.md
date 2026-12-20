# Roadmap

This document distinguishes **implemented** baseline functionality from
**planned** work, and records the reasoning behind scope choices.

## Implemented (baseline v0.1.0)

### Channel & commands

- Discord gateway adapter (outbound-only) with fail-closed allowlist
  authorization (guild/channel/user, bots ignored, DMs denied, silent
  denial).
- Control commands: `!status`, `!abort`, `!continue`, `!help`; plain text =
  new task; unknown commands treated as messages.
- Safe channel formatting: final text only, 2000-char chunking with `(n/m)`
  markers; optional tool-name-only progress lines.

### Task engine

- Durable task queue with lifecycle
  `queued → running → completed | failed | cancelled | interrupted`.
- Fresh Pi session per independent task; TTL-bounded explicit continuation;
  explicit refusal (with reason) when a session expired or the process
  restarted.
- Crash recovery: running → interrupted (never auto-replayed), queued →
  re-enqueued; transactional; audited in `task_status_history`.
- Graceful shutdown with bounded finalization window.
- Cancellation: queued (immediate) and running (Pi `abort`).

### Pi integration

- Pinned Pi 1.10.0 in the image; isolated agent directory; structured argv
  spawning; strict LF-only JSONL framing; correlated commands with timeouts;
  readiness probe; auto-restart with capped backoff; graceful termination
  (stdin → SIGTERM → SIGKILL).
- Incremental persistence of structured RPC events (redacted); extraction of
  final text, usage, errors, tool names.

### Storage & API

- SQLite WAL store: conversations, tasks, executions, execution events,
  approvals (schema only), messages, status history; FTS5 search with
  graceful degradation; transactional migrations.
- Read-only `/v1` REST API: health, readiness, tasks, task detail,
  execution events, conversations, message search, Prometheus metrics;
  optional bearer token; loopback-only publish.

### Operations

- Docker/Compose-only deployment; non-root container; capabilities dropped;
  health checks; restart policy; graceful shutdown; named volumes.
- Structured JSON logging with best-effort secret redaction; fail-closed
  eager config validation.
- Test suite (Vitest) with a mocked Pi subprocess fixture — no real Discord
  token, Ollama, or infrastructure needed.

## Planned (not implemented)

### Near-term

- **Task submission over REST** (with an authorization design first) — the
  API is currently read-only by deliberate choice.
- **Approval workflow** — wire the existing `approvals` table into an
  explicit human-authorization step for state-changing maintenance actions.
- **Multi-process Pi engine** — true parallel executions (the single-process
  baseline serializes them; `ARGUS_TASK_CONCURRENCY > 1` only manages the
  queue today).
- **Log/artifact retention controls** — operator-configurable pruning (the
  baseline deliberately never deletes history automatically).

### Later

- **Additional channel adapters** (e.g. Matrix, Slack, webhook ingress)
  behind the existing `ChannelAdapter`/`Notifier` interfaces.
- **Context retrieval/summarization pipelines** — curated, opt-in injection
  of stored history into new sessions (never automatic replay; see
  [ADR-0014](decisions/ADR-0014-history-vs-context.md)).
- **Metrics export hardening** — scrape-oriented exposition refinements,
  alerting hooks.
- **Bare-host process option** (launchd/systemd) — explicitly _not_ part of
  the baseline (containerization takes precedence); would require revisiting
  the container security posture documentation.
- **Encryption at rest / TLS termination** guidance and tooling.

## Scope choices worth recording

- **No frontend**: the brief specifies a minimal API surface; a dashboard is
  out of scope until the API stabilizes.
- **No commercial AI APIs**: all inference is local (host Ollama); the model
  is configurable, not hardcoded.
- **No automatic replay** of interrupted tasks: safety over convenience for
  maintenance actions with unknown effects.
- **Read-only API baseline**: smaller audit surface; write paths get their
  own authorization design later.
- **Single Pi process**: simpler recovery and session semantics; parallelism
  is a future engine change, not a config flag.

## Verification status

- 137 automated mocked tests across 15 suites (mocked Pi; no external
  services), plus 6 live integration tests
  (`test/integration/pi-live.test.ts`) gated on
  `ARGUS_INTEGRATION_TESTS=1` that run against the real containerized Pi
  and host Ollama (model resolution, session rotation/isolation/continuation,
  tool allowlist enforcement, TaskManager persistence, event redaction).
  The integration suite is skipped by default and is not part of `verify`.
- Production image built and smoke-tested end-to-end: healthy status,
  `/v1/ready` reporting database/Pi/Discord, graceful SIGTERM shutdown,
  online `VACUUM INTO` backup + `integrity_check` verified in-container.
- All gates (format, lint, typecheck, tests, build) run through Compose.
