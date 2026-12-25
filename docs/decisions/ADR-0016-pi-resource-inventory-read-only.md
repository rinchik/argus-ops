# ADR-0016: Pi resource inventory is read-only and container-scoped

> **2.0 direction:** [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) clarifies and revises
> the relevant parts of this decision for the planned shared-profile Compose / VPN-only architecture. The
> historical decision and implemented 1.x behavior are preserved below.

- Status: accepted
- Date: 2026-12-21

## Context

Operators have host Pi skills/extensions/packages they may want inside
Argus Ops, but the host Pi configuration (`~/.pi`) must never be mounted
or modified, and credentials/history/memory must never be imported.

## Decision

- Resource locations are explicit `ARGUS_PI_*` environment variables
  (extra skill/extension/prompt/package directories and single files),
  passed to Pi as structured argv (`--skill` / `--extension` /
  `--prompt-template`) at spawn time. Package directories load via
  `--extension` (Pi package discovery).
- `GET /v1/resources` + dashboard Resources page scan only the isolated
  agent directory and configured directories, reading only `SKILL.md`,
  prompt `*.md`, extension entry files, `package.json`, and
  `settings.json`. `auth.json`, `sessions/`, `memory/`,
  `models-store.json` are never read.
- Inventory is read-only: no installs, writes, or `pi` CLI execution by
  the server. Package installs happen explicitly via
  `docker compose exec argus pi install ...` inside the container.
- `--tools` allowlist is passed before resource flags and remains the
  effective tool boundary; extensions are flagged as executable code.
- Live `get_commands` / `get_available_models` diagnostics are
  best-effort; filesystem inventory works even when Pi is stopped.

## Consequences

- Operators can mount individual resource directories read-only and see
  exactly what Pi will load, with validation diagnostics.
- No risk of host credential/history leakage through the dashboard.
- Resource changes require a container restart (Pi is long-lived).
