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

## Codex verification defects — fixed 2026-12-29

- Blank screen: the route tree now renders under one `I18nProvider`
  (`web/src/App.tsx`).
- First-prompt deadlock: `handleSend` submits before attaching the
  event stream; the native stream resolves the latest submit run
  lazily. Live `run.thinking`/`run.toolcall`/`run.tool_update` events
  stream to the browser without entering durable task output.
- Commands: a typed `session_command` bridge op forwards real Pi RPC
  commands (state/tree/stats, models, thinking, modes, compact,
  steer/follow-up, abort/clear_queue, naming, navigation, presets,
  reload, operator `!bash`, `new_session`); unknown commands reject.
  The ack-only operations route was removed.
- Attachments: composer images upload to the media store and native
  turns forward them; small text files are inlined.
- Terminal: real PTY via util-linux `script` with `terminal_resize`
  window-size handling.
- Git and memory: `git_*` bridge ops through `GitService` (checkout
  approval-denied); memory reads/writes the real pi-memory markdown
  store (bounded list excerpts, append-only updates). Git/Memory/Ops
  panels render in the workspace.
- CSP: no inline scripts; `style-src 'unsafe-inline'` for React
  style props.

Validation: `./scripts/verify.sh` exit 0 (314 root, 51 web, 120
worker, 17 relay, 14 egress). Rendered-browser tests (Playwright,
disposable container against the live deployment) pass with zero
page/console errors and zero failed requests: chat first prompt,
Memory, Ops, Git and Settings subpanels. App left running via
`compose.native.yaml` with `docker/native.env`.
