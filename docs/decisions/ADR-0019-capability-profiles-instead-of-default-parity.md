# ADR-0019: Capability profiles instead of default host-Pi parity

> **2.0 direction:** [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) clarifies and revises
> the relevant parts of this decision for the planned shared-profile Compose / VPN-only architecture. The
> historical decision and implemented 1.x behavior are preserved below.

- Status: **proposed** (2026-12-21; implementation not started) —
  except the `bash` slice, accepted separately by
  [ADR-0021](ADR-0021-bash-and-readonly-host-workspace.md)
- Related plan: `application_roadmap/2026/12/01-interaction_visibility_and_capability_parity/plans/INTERACTION_VISIBILITY_AND_CAPABILITY_PARITY_MASTER_PLAN.md` (Phases 3–5)

## Context

The container Pi defaults to `read,grep,find,ls` in an empty workspace
with no extensions, so it cannot answer infrastructure questions the
host Pi can (health probes, library/life-index queries, web search).
Granting host parity by default would overturn the fail-closed tool
allowlist, the no-host-mounts boundary, and the read-only default that
justify running the bot in a hardened container at all.

## Decision (proposed)

Introduce explicit, operator-selected capability profiles while keeping
`read-only` as the default:

- `read-only` — current behaviour, unchanged.
- `diagnostics` — read-only tools plus a constrained `probe_http`
  extension (GET-only, allowlisted host:ports, timeout/size caps).
  No shell, no writes.
- `full` — adds `bash,edit,write` **inside the container only**, gated
  behind the approvals workflow; requires a separate accepted ADR
  before implementation.

Extensions (`pi-library`, `pi-life-index`, `pi-web-search`) are loaded
per profile from read-only mounts or container-local installs — never
from the host `~/.pi` directory. `pi-memory` and the MLX
`image-generation` skill stay excluded (personal data; host-only
runtime respectively).

## Consequences

- `ARGUS_PI_TOOLS`/`--tools` remains the hard boundary in every profile;
  extension-registered tools outside the allowlist stay disabled.
- Network egress beyond Ollama/Discord becomes an explicit operator
  decision (profile + allowlist + any host rebinds for loopback-only
  services), documented in `docs/runbook.md`.
- Web search, if enabled, is retrieval only and must obey the
  sanitised-query privacy rule (no secrets, internal IPs, or source).
