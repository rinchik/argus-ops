# Security

> **Version scope:** This is the implemented 1.x security model. The 2.0 security design is
> planned under [ADR-0025](decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) and the
> [active roadmap](../application_roadmap/README.md). The Pi worker has explicitly scoped shared-state access; the plan addresses writable mount risks,
> cross-platform store ownership, network restrictions and untrusted upstream code.

This document describes the trust boundaries, the authorization and
redaction models, the container hardening posture, and what the baseline
deliberately does **not** do.

## Trust boundaries

```mermaid
flowchart TB
    subgraph Untrusted
        DU[Discord users<br/>allowlisted only]
        EXT[External content<br/>tool output, web, files]
    end
    subgraph ArgusOps[Argus Ops container]
        AD[Discord adapter<br/>authz gate]
        TM[Task manager]
        PI[Pi agent<br/>read,grep,find,ls,bash<br/>(container only)]
        API[REST API<br/>read-only]
        DB[(SQLite)]
    end
    HOST[Host Ollama<br/>local inference]

    DU -->|messages| AD
    AD -->|authorized prompts only| TM --> PI
    PI -->|HTTP /v1| HOST
    PI <-->|untrusted tool results| EXT
    TM --> DB
    API --> DB
    API -.->|loopback only| OP[Operator]
```

- **Discord → Argus Ops**: only allowlisted guilds/channels/users pass the
  fail-closed gate; bots are always ignored; DMs denied; denial is silent.
- **Argus Ops → host**: the container reaches the host **only** for Ollama
  inference (`host.docker.internal:11434`) and the Discord gateway (outbound
  TLS). The one filesystem exception is the host documentation workspace,
  bind-mounted **read-only** at `/host-workspace` (`HOST_WORKSPACE`,
  default `/Volumes/Projects/workspace`) so the agent can consult project
  docs; it can never write to the host. No host home, no Docker socket,
  no host Pi/SSH credentials.
- **Agent → everything**: the agent's tools are restricted by
  the `ARGUS_PI_TOOLS` allowlist (default `read,grep,find,ls,bash`;
  `edit`/`write` excluded) and reinforced by appended agent
  instructions. `bash` is confined to the non-root, capability-dropped
  container and is prompt-restricted to non-destructive diagnostics;
  residual risk (reading/exfiltrating what the read-only mount exposes)
  is accepted in [ADR-0021](decisions/ADR-0021-bash-and-readonly-host-workspace.md).
  Tool results are untrusted input; the app never executes
  anything derived from them.
- **Operator → Argus Ops**: the REST API and dashboard are published on
  a single configured host interface (`ARGUS_API_BIND`; loopback by
  default, one LAN/VPN IP when set — never `0.0.0.0`, ADR-0023),
  bearer-token protected when `ARGUS_API_TOKEN` is set (mandatory
  off-loopback), guarded by a Host-header allowlist (DNS-rebinding),
  strict CSP/no-CORS headers, and timing-safe token comparison.

## Authorization

- Discord: see [ADR-0008](decisions/ADR-0008-discord-fail-closed-authz.md)
  and [docs/discord-setup.md](discord-setup.md). Empty allowlists abort
  startup; `*` is an explicit per-dimension opt-in.
- REST API / dashboard: bearer token when `ARGUS_API_TOKEN` is set;
  otherwise the single-interface binding is the control, and
  non-loopback requests without a token are `401` (fail closed).
  There are no write endpoints, so the API cannot mutate state. Model/tool content is
  rendered as sanitized text in the dashboard (no raw HTML).
- Task cancellation: `!abort` is scoped to the caller's own conversation —
  a task id from another conversation is reported as not found.

## Prompt handling and execution safety

- Discord text is **never** interpolated into a shell or command string. Pi
  is spawned with structured argv; prompts travel as JSON records over
  stdin.
- JSONL framing splits only on LF and is immune to Unicode separator
  characters inside strings, so adversarial model/tool content cannot
  corrupt protocol parsing ([ADR-0005](decisions/ADR-0005-lf-only-jsonl-framing.md)).
- No automatic replay of destructive actions: after an unexpected
  termination, running tasks become `interrupted` and are never retried
  automatically ([ADR-0010](decisions/ADR-0010-task-lifecycle-recovery.md)).
- The approvals table exists for a future explicit-authorization workflow;
  the baseline does not execute maintenance actions on its own.
- Attachment bytes are stored as content-addressed files under
  `/var/lib/argus/media/` with metadata only in SQLite. MIME type is
  sniffed from magic bytes (client-supplied types are never trusted),
  caps are 10 MiB / 4 per message, non-image files are never executed
  and never placed on `/host-workspace`, and base64 appears only
  transiently at the Pi RPC boundary (Phases 10–11, ADR-0022).

## Secrets and redaction

- Secrets enter only via environment variables (`.env`, compose
  `environment:`, or Docker secrets). Nothing is committed: `.env` is
  gitignored and `.dockerignore` keeps it (and data files, logs, and
  databases) out of images and the repo.
- Secret redaction (always on) applies best-effort redaction to log
  records and stored execution events: Discord tokens, bearer tokens,
  `key=value` secret assignments, AWS access key ids, `sk-` style keys, and
  URL-embedded credentials are masked; values under suspicious key names
  (`authorization`, `token`, `apikey`, `secret`, `password`) are masked
  entirely.
- **Redaction is obfuscation, not a confidentiality guarantee.** Treat logs
  and stored tool output as sensitive regardless.
- No real SSH credentials are configured in the baseline; the container
  includes only the OpenSSH _client_ binaries for future, explicitly
  configured infrastructure access.

## Container hardening (baseline)

- Dedicated non-root user (`uid 10001`); the process never runs as root.
- `cap_drop: ALL` and `no-new-privileges` in Compose.
- No privileged mode, no host network, no host PID namespace, no Docker
  socket, no host home/Pi/SSH mounts.
- Config files (Pi agent dir) live in a dedicated named volume seeded from
  the image; the host Pi config is never mounted or modified. Pi
  resources may be mounted as individual read-only directories only —
  never `auth.json`, sessions, or memory
  ([pi-resources.md](pi-resources.md)).
- Restart policy `unless-stopped`; graceful shutdown via `init` (tini) +
  `stop_grace_period`.
- The image installs only needed system packages (`ca-certificates`,
  `curl`, `git`, `ripgrep`, `openssh-client`) and production npm
  dependencies.

## What the baseline does NOT do

- No encryption at rest for the SQLite file (volume-level encryption is an
  operator choice; the DB contains prompts, results, and redacted events).
- No TLS on the REST API (loopback-only by design; terminate TLS at a
  reverse proxy if remote access is ever needed).
- No rate limiting on the API (loopback trust model).
- No authentication for Discord beyond allowlists (no per-user roles).
- No automatic pruning/deletion of history (see
  [docs/data-model.md](data-model.md)).

## Incident response notes

- To revoke bot access: remove ids from the allowlists and restart, or reset
  the token in the Developer Portal.
- To inspect what the agent did: `GET /v1/tasks/:id/events` (authenticated).
- To audit configuration: every startup logs config-derived decisions
  (migrations applied, Discord enabled/disabled, restart recovery results).
