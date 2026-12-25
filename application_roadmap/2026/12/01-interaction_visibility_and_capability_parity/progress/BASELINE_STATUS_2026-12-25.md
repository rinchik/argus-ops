# Argus Ops 1.x historical roadmap snapshot

> Archived 2026-12-25. This is a historical planning document and contains older
> status statements. The current roadmap is [here](../../../../README.md).

This document distinguishes **implemented** baseline functionality from
**planned** work, and records the reasoning behind scope choices.

## Implemented (baseline v0.1.0 + dashboard/resources, 2026-12-21)

### Web dashboard & Pi resources (added 2026-12-21)

- React/TypeScript/Vite dashboard served same-origin from the existing
  container (`dist/web`); Overview, Tasks, Conversations, Executions
  (reconstructed timelines + raw JSON), Audit, Analytics, Resources.
  Read-only, no login, SSE live updates with polling fallback.
- Extended read-only `/v1` API: `/v1/overview`, `/v1/executions`,
  `/v1/audit`, `/v1/analytics`, `/v1/resources`, `/v1/stream`,
  conversation search + date filters, task search. DNS-rebinding Host
  guard, security headers, timing-safe token comparison.
- Pi resource support: `ARGUS_PI_*` skill/extension/prompt/package
  configuration passed at spawn time; read-only inventory scanner that
  never reads auth/session/memory files; Resources page + docs.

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

### In planning (2026-12-21) — see `application_roadmap/2026/12/01-interaction_visibility_and_capability_parity/plans/INTERACTION_VISIBILITY_AND_CAPABILITY_PARITY_MASTER_PLAN.md`

- **Interaction visibility**: persist every Discord interaction
  (inbound + outbound control-command replies) with sender, kind, and
  timestamps, and render attribution in the dashboard
  (ADR-0018, proposed). Reported gap: `!status` is answered in Discord
  but invisible in the dashboard.
- **Capability profiles**: `diagnostics` (allowlisted HTTP probes) and
  opt-in `full` profiles, extension parity for `pi-library`,
  `pi-life-index`, and `pi-web-search` inside the container, and a
  homelab runbook (`docs/runbook.md`) seeded into the agent context
  (ADR-0019, proposed). Reported gap (2026-12-21, since partly closed
  by ADR-0021 `bash` + `/host-workspace`): the container Pi could not
  answer "is the cam server up?" (read-only tools, empty workspace).
- **Web chat over VPN as primary interface**: channel-agnostic ingest
  core, three authenticated write endpoints, and a chat UI in the
  existing SPA; Discord deprecated, then removed (ADR-0020, proposed).
  Discord is no longer treated as the primary source.
- **Previous-conversation context**: bounded, redacted, same-conversation
  history injected on fresh sessions only (live `continueTask` sessions
  unchanged); amends ADR-0014 in part (ADR-0022, accepted; Phase 9
  implemented).
- **Images and media, both directions**: inbound attachments stored as
  files (DB metadata only) and sent to the model via Pi RPC `images`
  (vision models only) or as task-workspace file references; outbound
  media via a media-aware notifier and authenticated download route
  (ADR-0022, accepted; Phases 10–11 implemented). No image generation — host-only MLX skill stays
  excluded.
- **Implemented slice of the above plan (2026-12-21)**: `bash` by
  default plus a read-only `/host-workspace` mount (ADR-0021) — this
  already answers simple health probes, but the allowlisted
  `probe_http` diagnostics profile (Phase 3) and `edit`/`write`
  (Phase 5) remain planned.

### Near-term

- **Task submission over REST** (with an authorization design first) — the
  API is currently read-only by deliberate choice.
- **Approval workflow** — wire the existing `approvals` table into an
  explicit human-authorization step for state-changing maintenance actions.
- **Multi-process Pi engine** — true parallel executions (the single-process
  baseline serializes them; concurrency is a constant 1).
- **Log/artifact retention controls** — operator-configurable pruning (the
  baseline deliberately never deletes history automatically).

### Later

- **Additional channel adapters** (e.g. Matrix, Slack, webhook ingress)
  behind the existing `ChannelAdapter`/`Notifier` interfaces.
- **Context retrieval/summarization pipelines** — curated, opt-in injection
  of stored history into new sessions (never automatic replay; see
  [ADR-0014](../../../../../docs/decisions/ADR-0014-history-vs-context.md)).
- **Metrics export hardening** — scrape-oriented exposition refinements,
  alerting hooks.
- **Bare-host process option** (launchd/systemd) — explicitly _not_ part of
  the baseline (containerization takes precedence); would require revisiting
  the container security posture documentation.
- **Encryption at rest / TLS termination** guidance and tooling.

## Scope choices worth recording

- **Conversation context is same-conversation and bounded only**
  (planned, ADR-0022): history injection is an explicit amendment to
  ADR-0014, not automatic replay; cross-conversation context and
  auto-summarization are out of scope in v1.

- **Dashboard is read-only**: write actions (task submission, approvals)
  still need an authorization design first; the API remains read-only.
- **No commercial AI APIs**: all inference is local (host Ollama); the model
  is configurable, not hardcoded.
- **No automatic replay** of interrupted tasks: safety over convenience for
  maintenance actions with unknown effects.
- **Read-only API baseline**: smaller audit surface; write paths get their
  own authorization design later.
- **Single Pi process**: simpler recovery and session semantics; parallelism
  is a future engine change, not a config flag.

## Verification status

- 160 automated mocked backend tests across 17 suites plus 17 frontend
  tests (mocked Pi; no external services), plus 6 live integration tests
  (`test/integration/pi-live.test.ts`) gated on
  `ARGUS_INTEGRATION_TESTS=1` that run against the real containerized Pi
  and host Ollama (model resolution, session rotation/isolation/continuation,
  tool allowlist enforcement, TaskManager persistence, event redaction).
  The integration suite is skipped by default and is not part of `verify`.
- Production image built and smoke-tested end-to-end: healthy status,
  `/v1/ready` reporting database/Pi/Discord, graceful SIGTERM shutdown,
  online `VACUUM INTO` backup + `integrity_check` verified in-container.
- All gates (format, lint, typecheck, tests, build) run through Compose.
