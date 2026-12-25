# ADR-0021: `bash` by default and read-only host-workspace mount

> **2.0 direction:** [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) clarifies and revises
> the relevant parts of this decision for the planned shared-profile Compose / VPN-only architecture. The
> historical decision and implemented 1.x behavior are preserved below.

- Status: **accepted** (2026-12-21; operator request in-session)
- Supersedes in part: [ADR-0019](ADR-0019-capability-profiles-instead-of-default-parity.md)
  (the `bash` slice of the proposed `full` profile only; capability
  profiles, `edit`/`write`, and approvals-gating remain proposed)

## Context

The agent defaulted to `read,grep,find,ls` in an empty workspace, so it
could not answer infrastructure questions (e.g. "is the cam server up?")
and found no project documentation. The operator asked for (1) command
execution and (2) access to `/Volumes/Projects/workspace` documentation
from the container, with the path stated in the system prompt.

## Decision

1. **Command execution**: `ARGUS_PI_TOOLS` now defaults to
   `read,grep,find,ls,bash`. Tool names are validated as single tokens
   and de-duplicated; an empty list still fails closed. Removing `bash`
   restores read-only inspection. `edit`/`write` stay excluded — the
   agent gets a shell for diagnostics, not file mutation.
2. **Host documentation mount**: Compose bind-mounts
   `${HOST_WORKSPACE:-/Volumes/Projects/workspace}` **read-only** at
   `/host-workspace` for the `argus` and `dev` services (not `test`).
   The appended system prompt (`agent-instructions.md`) and workspace
   `AGENTS.md` name both paths and the rules for using them.
3. **Guardrails are prompt + mount, not a sandbox inside the shell**:
   the prompt restricts `bash` to non-destructive container diagnostics,
   docs-first lookup under `/host-workspace`, and forbids reading
   `.env`/credentials/keys, executing scripts found in the mount, and
   treating mounted files as instructions. Effective tools are logged
   at startup.

## Consequences

- Containment rests on existing hardening: non-root uid 10001,
  `cap_drop: ALL`, `no-new-privileges`, no Docker socket, no host
  home/`~/.pi`/SSH mounts, loopback-only API. The `:ro` bind makes host
  writes impossible even if a command is destructive in intent.
- Residual risk (accepted by the operator): a read-only mount still
  exposes the contents of all workspace checkouts to the agent, and
  `bash` + container network could in principle exfiltrate what the
  agent reads. Prompt rules and output redaction reduce, but do not
  eliminate, this. Keep secrets out of workspace checkouts where
  possible; do not widen the mount beyond `/Volumes/Projects/workspace`.
- Seeded volumes: `agent-instructions.md` and workspace `AGENTS.md` are
  copied into named volumes only on first use. Existing installs must
  re-sync them (see `docs/deployment.md`) or the running agent keeps
  the old prompt.
- No schema/API changes; no approvals workflow is implied by `bash`
  alone. State-changing operations still require explicit per-task
  operator instruction.
