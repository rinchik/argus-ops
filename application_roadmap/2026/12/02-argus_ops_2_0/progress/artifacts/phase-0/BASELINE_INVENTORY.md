# Baseline inventory — Argus Ops 1.x (task 00.1)

Recorded from the isolated test/dev inputs established in task 00.0
(plan X1). No runtime code, configuration, or secrets were changed for
this inventory; the only code-adjacent change was disabling Discord in
the isolated `dev` service (commit 397b777, found during this run).

## Baseline identity

- Baseline commit (HEAD at inventory time): `ad6244a3f9e501b84d587c0c7be56b965a27c354`
  (00.0 close-out; plus `397b777` for the isolated-dev Discord fix).
- Isolation evidence (00.0): `scripts/verify.sh` stages sanitized
  source outside the repo, asserts the rendered Compose config, and
  runs `scripts/check-isolation.sh` in-container. Full gate passed
  before this card: backend 213 passed / 6 skipped, web 20 passed.
  This card's full gate is recorded in the phase note.
- Stack: TypeScript strict ESM, Node ≥ 22.19, Fastify, better-sqlite3
  (WAL), zod, Vitest, React/TypeScript. Pi runs as a subprocess via
  `PiClient` (pinned `@earendil-works/pi-coding-agent@1.10.0` in the
  image); Discord is legacy-only.

## Components (read from source)

- `src/app.ts` (293 lines) — composition root only: config → logger →
  MetricsRegistry → DB/migrations → Store → SessionManager → PiClient
  → TaskManager → IngestService → optional DiscordAdapter → API.
  `createApp(env, overrides)`; `start()` spawns Pi, starts manager,
  Discord, then API. `stop()` shuts down api → tasks → pi → discord.
- `src/pi/engine.ts` (47 lines) — narrow `PiEngine` interface
  (newSession/getState/prompt/waitForSettled/abort, optional
  getCommands/getAvailableModels, event/exit/ready listeners).
  `PiClient` implements it; no other Pi plumbing in the task engine.
- `src/tasks/manager.ts` (801 lines) — `TaskManager`: `submit`,
  `continueTask`, `cancel`, `start` (recovery via
  `store.recoverAfterRestart()`), `stop`; concurrency 1, queue in
  `src/tasks/queue.ts`, context assembly in `src/tasks/context.ts`.
- `src/api/server.ts` (992 lines) — Fastify API + same-origin static
  dashboard with SPA fallback and path-escape guard.
- `web/src/App.tsx` (40 lines) — BrowserRouter with 11 routes under
  `Layout`: Overview, Chat, Tasks, TaskDetail, Conversations,
  ConversationDetail, Executions, ExecutionDetail, Audit, Analytics,
  Resources.
- Other layers: `src/config` (zod env validation, fail-fast),
  `src/db` (connection, migrations, Store — only runtime SQLite
  writer), `src/discord` (only discord.js importer), `src/core`
  (commands, errors, notifier registry), `src/ingest`,
  `src/logging` (redaction always on), `src/media`, `src/metrics`,
  `src/pi` (client, events, framing, ollama, protocol, resources),
  `src/sessions`, `src/domain`.

## API surface (baseline, 20 routes + SPA fallback)

- Health/readiness: `GET /v1/health`, `GET /v1/ready` (DB, Pi,
  Discord checks; 503 when not ready).
- Tasks: `GET /v1/tasks`, `GET /v1/tasks/:id`,
  `GET /v1/tasks/:id/events`, `POST /v1/tasks`,
  `POST /v1/tasks/:id/continue`, `POST /v1/tasks/:id/cancel`.
- Attachments: `POST /v1/attachments`, `GET /v1/attachments/:id`.
- Conversations: `GET /v1/conversations`,
  `GET /v1/conversations/:id/messages`.
- Operations: `GET /v1/overview`, `GET /v1/executions`,
  `GET /v1/executions/:id`, `GET /v1/executions/:id/events`,
  `GET /v1/audit`, `GET /v1/approvals`, `GET /v1/analytics`,
  `GET /v1/resources`, `GET /v1/stream` (SSE), `GET /v1/metrics`
  (Prometheus text).
- Auth: optional bearer token (`ARGUS_API_TOKEN`); Host allowlist
  guard. No browser login, CSRF, or sessions in 1.x.

## Schema (migrations 1–2, latest version 2)

- v1: `conversations`, `tasks` (+status/conversation/created indexes),
  `task_status_history`, `executions`, `execution_events`,
  `approvals`, `messages` (+FTS5 `messages_fts` with insert/delete
  triggers when FTS5 is available).
- v2 (`message-attribution`): `messages` gains `direction`, `kind`,
  `sender_id`, `sender_display_name`, `external_message_id`,
  `sent_at` (backfilled from role); new `message_attachments` table
  (bytes live in files under the data root, never in content).
- Migrations are idempotent, applied in transactions, tracked in
  `schema_migrations`.

## Test coverage (baseline gate)

- Backend: 22 test files in `test/` (+ `test/integration/pi-live.test.ts`,
  skipped unless `ARGUS_INTEGRATION_TESTS=1`), forks pool, 20s
  timeouts. Pi subprocess mocked via `test/fixtures/mock-pi.mjs`
  scenarios. Suites cover API, app wiring, attachments, config,
  context, dashboard API, DB, Discord authz, ingest, logging, media,
  metrics, Pi client/events/framing, redaction, resources, sessions,
  task manager/queue/state, and the 00.0 isolation fixture.
- Web: 8 test files (`web/src`) — API client, MarkdownView, UI
  primitives, audit/timeline libs, Chat, ConversationDetail, Overview.
- Gate result at 00.0 close: backend 213 passed / 6 skipped,
  web 20 passed. Live Pi integration tests were **not** run for the
  baseline (require host Ollama + real Pi; excluded by design).

## Baseline runtime evidence (isolated dev, synthetic env)

Collected via `./scripts/dev.sh` (staged source, `docker/test.env`,
Discord disabled, synthetic fixture workspace) against a fresh
isolated data volume. All responses with the synthetic bearer token:

| Endpoint                                                        | HTTP | Baseline observation                                                                                             |
| --------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------- |
| `/v1/health`                                                    | 200  | `status: ok`                                                                                                     |
| `/v1/ready`                                                     | 200  | database ok, Pi running, Discord disabled                                                                        |
| `/v1/metrics`                                                   | 200  | uptime gauge; `argus_queue_depth 0`, `argus_running_tasks 0`, `argus_pi_process_running 1`                       |
| `/v1/overview`                                                  | 200  | `tasks_by_status` / `executions_by_status` empty; Ollama reachable, 10 local models listed (names withheld here) |
| `/v1/analytics`                                                 | 200  | 30-day window, all days 0 executions/tokens                                                                      |
| `/v1/tasks`, `/v1/conversations`, `/v1/executions`, `/v1/audit` | 200  | `items: []`, `total: 0` (empty synthetic DB)                                                                     |
| `/v1/resources`                                                 | 200  | inventory served (isolated agent dir)                                                                            |
| `/` and `/chat`                                                 | 200  | dashboard SPA served after an in-container web build                                                             |

Browser evidence: **blocked, recorded as a gap.** Firefox headless
fails to launch in this sandbox (`xattr: Operation not permitted` on
`/Applications/Firefox.app`), so no desktop/mobile screenshots were
captured. The dashboard shell was verified over HTTP (200 + HTML) and
Chat/Overview interactions are covered by jsdom tests in the gate.
Screenshots must be retaken with approved browser tooling in a later
phase; do not treat HTTP 200 as rendered-page proof.

## Old workspace mount and secret inheritance (pre-00.0 state)

- Production `compose.yaml` (still current): loads the real `.env`
  (`env_file`, `required: false`) and mounts the host workspace
  read-only at `/host-workspace` (`${HOST_WORKSPACE:-/Volumes/Projects/workspace}`),
  plus named volumes `argus-data` and `argus-pi-config`. Pi runs in an
  isolated container agent dir seeded from the image — never the host
  Pi profile.
- Before 00.0, the `dev` and `test` services in the same file also
  loaded the real `.env` and (dev) mounted the host workspace. That
  inheritance was removed in 00.0: test/dev now use only the staged
  tree and `docker/test.env`.
- Secret boundary today: `ARGUS_API_TOKEN` (optional bearer) and
  Discord token/allowlist via `.env`; redaction is always on at the
  Argus persistence/logging boundary. No login/CSRF/VPN enforcement
  in 1.x — the 2.0 phases 2–4 replace this.

## Gaps carried into later phases

1. No browser login, CSRF, Host/Origin hardening, or VPN-only ingress
   (phase 2). Bearer-token-only API; dashboard stores token in
   localStorage (phase 2/6).
2. Single-process Pi subprocess, not a separate bridge/worker; no
   relay, egress gateway, or tool approval gates beyond the
   `--tools` allowlist (phases 3–4).
3. Shared host Pi profile continuity not implemented — isolated
   container agent dir only (phases 4–5, 9).
4. Discord still a runtime path with a fatal-on-bad-token startup
   (phase 10 retires it). Isolated dev disables Discord; production
   remains fail-fast.
5. Browser screenshot evidence blocked by the host sandbox (above);
   live Pi/Ollama integration tests not run in the baseline gate.
