# Argus Ops

> **Argus Ops 2.0 direction (planned):** the project is moving to a VPN-only browser console
> with a fully containerized Pi worker, shared CLI session/memory/configuration, audited Pi Web source
> adoption, and Discord retirement.
> The [2.0 roadmap](application_roadmap/2026/12/02-argus_ops_2_0/plans/ARGUS_OPS_2_0_MASTER_PLAN.md)
> and [ADR-0025](docs/decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md)
> describe the target. The capabilities and commands below describe the currently implemented 1.x.

Self-hosted AI agent orchestration platform for infrastructure monitoring,
diagnostics, and autonomous maintenance.

Argus Ops connects a Discord channel to a **local** AI agent runtime
([Pi](https://pi.dev) coding agent in RPC mode, running against a local
[Ollama](https://ollama.com) instance), persists everything durably in
SQLite, and exposes a minimal read-only REST API for inspection. All
inference stays on your network — no commercial AI APIs, no cloud inference.

**Deployment is Docker-first**: Docker + Docker Compose are the only host
prerequisites. The container bundles Node.js, a pinned Pi coding agent, and
diagnostics tooling. There is no host-side install step.

## What it does

- **Discord channel adapter** — accepts task prompts from allowlisted
  guilds/channels/users (deny by default), answers control commands
  (`!status`, `!abort`, `!continue`, `!help`), and reports outcomes back to
  the originating channel. Outbound-only connection; no inbound ports.
- **Durable task queue** — every request becomes a task with a full lifecycle
  (`queued → running → completed | failed | cancelled | interrupted`),
  auditable status history, and crash recovery (running tasks become
  `interrupted`, never auto-replayed).
- **Pi agent engine** — one long-lived `pi --mode rpc --no-session` process;
  a fresh model session per independent task; explicit, TTL-bounded
  continuation for follow-ups; strict LF-delimited JSONL framing; streamed
  tool/reasoning events persisted incrementally.
- **SQLite store (WAL)** — conversations, messages (with FTS5 search),
  tasks, executions, execution events, approvals, status history. Migrations,
  foreign keys, indexes, transactions. No automatic deletion.
- **Web dashboard** — React/TypeScript SPA served same-origin by the
  container: overview, tasks, searchable conversation history, execution
  explorer with reconstructed timelines, audit, analytics, and a Pi
  resource inventory. Read-only, no login, single host interface
  (loopback by default; LAN IP via `ARGUS_API_BIND`).
- **REST API (`/v1`)** — health, readiness, overview, tasks, executions,
  execution event history, conversations, message history (searchable),
  audit, analytics, Pi resources, SSE stream, Prometheus metrics.
  Single host interface by default (loopback); optional bearer token,
  required off-loopback.
- **Safety posture** — fail-closed config and authorization, secret
  redaction in logs and stored events, no raw reasoning/tool output in
  channels, structured argv spawning (no shell interpolation), non-root
  container with all capabilities dropped.

## Quick start

Prerequisites: Docker with the Compose plugin, and a reachable Ollama on the
host (default `http://host.docker.internal:11434` from inside the container).

```sh
cp .env.example .env        # then edit: Discord token + allowlists, model
docker compose up -d --build
docker compose ps           # wait for "healthy"
curl http://127.0.0.1:8090/v1/ready
```

Without `ARGUS_DISCORD_TOKEN` the service still starts and serves the API;
the Discord adapter stays disabled (logged as a warning).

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
| [docs/discord-setup.md](docs/discord-setup.md)        | Creating the bot, intents, permissions, allowlists                    |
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
  discord/     gateway adapter, authz, commands, formatting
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

Baseline implementation (v0.1.0): see [docs/roadmap.md](docs/roadmap.md) for
what is implemented versus planned. Known limitations are documented there
and in [docs/security.md](docs/security.md).
