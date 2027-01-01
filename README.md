# Argus Ops

> **Argus Ops 2.0:** the native browser console and containerized Pi worker run against the
> operator's real shared Pi profile with no browser login. Discord has been retired; historical
> Discord records remain readable. The [2.0 roadmap](application_roadmap/2026/12/02-argus_ops_2_0/plans/ARGUS_OPS_2_0_MASTER_PLAN.md)
> and [ADR-0025](docs/decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md)
> describe the architecture. [Application functionality recovery](application_roadmap/2027/01/01-application_functionality/backlog/START_HERE.md)
> covers the deployed interface, worker and Operations workflows.

Self-hosted AI agent orchestration platform for infrastructure monitoring,
diagnostics, and autonomous maintenance.

Argus Ops connects a local, no-login browser console to a **local** AI agent runtime
([Pi](https://pi.dev) coding agent in RPC mode, running against a local
[Ollama](https://ollama.com) instance), persists everything durably in
SQLite, and exposes a REST API for chat and operational inspection. All
inference stays on your network — no commercial AI APIs, no cloud inference.

**Deployment is Docker-first**: Docker + Docker Compose are the only host
prerequisites. The container bundles Node.js, a pinned Pi coding agent, and
diagnostics tooling. There is no host-side install step.

## What it does

- **Local web console** — session chat, files, terminal, memory, resources,
  and audit over loopback only (`127.0.0.1:18090` on this machine); no login or API token.
  Discord was retired after the local replacement passed acceptance; its
  historical records remain in the database.
- **Durable task queue** — every request becomes a task with a full lifecycle
  (`queued → running → completed | failed | cancelled | interrupted`),
  auditable status history, and crash recovery (running tasks become
  `interrupted`, never auto-replayed).
- **Pi agent engine** — shared native Pi sessions and browser/CLI ownership handoff;
  strict LF-delimited JSONL framing; streamed
  tool/reasoning events persisted incrementally.
- **SQLite store (WAL)** — conversations, messages (with FTS5 search),
  tasks, executions, execution events, approvals, status history. Migrations,
  foreign keys, indexes, transactions. No automatic deletion.
- **Web dashboard** — React/TypeScript SPA served same-origin by the
  container: overview, tasks, searchable conversation history, execution
  explorer with reconstructed timelines, audit, analytics, and a Pi
  resource inventory, authenticated browser chat, single host interface
  (loopback by default; LAN IP via `ARGUS_API_BIND`).
- **REST API (`/v1`)** — health, overview, tasks, executions,
  execution event history, conversations, message history (searchable),
  audit, analytics, Pi resources, SSE stream, Prometheus metrics.
  Single host interface by default (loopback); optional bearer token,
  required off-loopback.
- **Safety posture** — fail-closed config and authorization, secret
  redaction in logs and stored events, no raw reasoning/tool output in
  channels, structured argv spawning (no shell interpolation), non-root
  container with all capabilities dropped.

## Quick start

Prerequisites: Docker Compose, the existing Pi profile and the configured local Ollama endpoint.
For first attachment, back up the profile and existing history, close Pi CLI, and populate the
ignored native configuration with the actual local paths and credentials as described in
[deployment](docs/deployment.md).

```sh
docker compose --env-file docker/native.env -f compose.yaml \
  -f compose.native.yaml --profile bridge up -d --build
```

Open the local application at `http://127.0.0.1:18090` on this machine — no sign-in.
The host port is `ARGUS_API_HOST_PORT` (18090 in `docker/native.env`; compose default 8090);
the in-container bind stays `8090`.
The existing profile and Argus data remain authoritative.

Full deployment, upgrade, backup, and recovery instructions:
[docs/deployment.md](docs/deployment.md).

## Configuration

Everything is configured through `ARGUS_*` environment variables, validated
eagerly at startup (invalid config aborts the process). See
[docs/configuration.md](docs/configuration.md) for the complete reference and
[.env.example](.env.example) for a commented template.

## Development

All workflows run through Compose — no host Node.js required. Tests and
development run only through the isolated wrappers (task 00.0): they stage
a sanitized source copy outside the repo and use the synthetic
`docker/test.env`, never the real `.env` or host workspace:

```sh
./scripts/verify.sh                               # all gates (backend + frontend)
./scripts/verify.sh -- npm run typecheck          # strict TS
./scripts/verify.sh -- npm run lint               # ESLint
./scripts/verify.sh -- npm run build              # production build
./scripts/dev.sh                                  # watch mode (loopback only)
```

Conventions and agent instructions: [AGENTS.md](AGENTS.md).

## Documentation

| Document                                              | Contents                                                              |
| ----------------------------------------------------- | --------------------------------------------------------------------- |
| [docs/architecture.md](docs/architecture.md)          | Components, data flow, task lifecycle, session model (diagrams)       |
| [docs/configuration.md](docs/configuration.md)        | Every environment variable, defaults, validation rules                |
| [docs/discord-setup.md](docs/discord-setup.md)        | Historical (retired) — Discord setup reference                        |
| [docs/pi-integration.md](docs/pi-integration.md)      | RPC protocol, framing rules, events, models, tool policy              |
| [docs/dashboard.md](docs/dashboard.md)                | Web dashboard: navigation, live updates, authentication, dev workflow |
| [docs/pi-resources.md](docs/pi-resources.md)          | Skills, extensions, prompt templates, packages (container-scoped)     |
| [docs/data-model.md](docs/data-model.md)              | Tables, indexes, FTS5, state transitions, retention                   |
| [docs/api.md](docs/api.md)                            | REST endpoints, errors, pagination, auth, metrics                     |
| [docs/security.md](docs/security.md)                  | Trust boundaries, authz model, redaction, container hardening         |
| [docs/deployment.md](docs/deployment.md)              | Install, upgrade, backup/recovery, troubleshooting                    |
| [docs/roadmap.md](docs/roadmap.md)                    | Implemented vs planned; next steps                                    |
| [docs/runbook.md](docs/runbook.md)                    | Homelab inventory, container reachability, read-only diagnostics      |
| [application_roadmap/](application_roadmap/README.md) | Development tracks, backlogs, and progress                            |
| [docs/decisions/](docs/decisions/)                    | Architecture Decision Records (ADRs)                                  |

## Repository layout

```
src/
  api/         Fastify v1 REST API
  config/      zod schema + fail-closed loader
  core/        shared types, error taxonomy
  db/          SQLite connection, migrations, store
  domain/      task state machine
  logging/     JSON logger + secret redaction
  metrics/     Prometheus registry
  pi/          RPC client, JSONL framing, protocol types, event extraction
  sessions/    active-session / continuation policy
  tasks/       durable queue + lifecycle manager
web/           React/Vite dashboard (built into the runtime image)
docker/
  pi-config/         isolated Pi agent dir defaults (models, instructions, skills)
  workspace-default/ agent workspace defaults (AGENTS.md)
test/          Vitest suites (mocked Pi subprocess; no external services)
docs/          documentation + ADRs
```

## Status

The native shared-profile application is deployed. Chat, model selection and session recovery
remain unreliable. See [the roadmap](docs/roadmap.md) for the recovery plan and verification status.
