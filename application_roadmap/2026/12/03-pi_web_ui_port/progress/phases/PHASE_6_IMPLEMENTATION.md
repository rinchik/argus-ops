# Phase 6 (UI.6) — Integration and deployment

## Result

The complete Pi Web UI port (UI.1a–UI.6c) is implemented, verified, and
deployed. The redesigned application is running at
`http://127.0.0.1:8090` (loopback, no login).

## What shipped

- Upstream `agegr/pi-web` v0.9.3 (pinned commit
  `0876cf4eecdc345da3a58f4418d5af96e45b33e7`) browser closure extracted to
  `web/src/pi-web/` with MIT attribution; transport rewired to Argus `/v1`
  via `argus-api.ts`, `argus-event-source.ts`, and a rewritten
  `agent-client.ts`.
- Backend: worker-owned `session_history` projection, enriched session
  discovery (real titles/cwd/last activity), per-ref conversations in
  `native-dispatch`, run/ref-bound native streaming, `terminal_output`
  ring-buffer op end-to-end.
- Terminal, file explorer/viewer, git status/diff, settings, models,
  skills, agents, plugins, enabled-models, session search, directory
  browsing, and composer @-index/skills all run on native `/v1`
  resources/files. Cloud auth, upstream discovery, package installs and
  catalog refresh are disabled with explicit messages; profile mutations
  remain CLI-managed; browser only ever sees opaque refs.
- Tool-gate fix: `ssh-diagnostic` remote `command` args are exempt from
  worker-local root scoping (validated byte-identically against
  `approvedCommands` by the gate server).

## Validation

- `./scripts/verify.sh` exit 0: control-plane 314 passed (8 skipped),
  web 50, worker 114, relay 17, egress 14.
- `./scripts/native-smoke.sh` PASS (synthetic profile, fake model,
  loopback sshd): resume, SSH health + approved command, denials,
  missing-session 404, network probes.
- Live deploy: `docker compose --env-file docker/native.env -f
  compose.yaml -f compose.native.yaml --profile bridge up -d --build`;
  health/UI/chat/overview all 200; `native-sessions` returns real
  sessions, `native-resources/models` returns the local model,
  `native-files/roots` returns approved roots.

## Residual risks / follow-ups

- `ensureNewSession` records the selected cwd as `projectScope`; Pi
  session cwd itself is process-bound in this Pi version (no per-session
  cwd in RPC `new_session`).
- File writes/moves/deletes remain approval-gated server-side; binary
  file previews are limited by the worker's 1 MB text read bound.
- Settings panels are read-only for profile resources (CLI-managed);
  subagent profile/settings edits show an explicit message.
- Worker terminal is a pipe-based `/bin/sh`, not a PTY; resize is
  accepted but has no window-size semantics.
- No browser-interaction screenshot comparison was captured in this
  run; the shell renders upstream CSS verbatim against the pinned donor.
