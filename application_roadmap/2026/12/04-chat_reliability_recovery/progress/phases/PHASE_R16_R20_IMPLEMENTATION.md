# R.16–R.20 Operational Recovery — Implementation Notes

Baseline: `3769b2b`. Commits (not pushed): `f969553`, `a173b33`,
`b9592ec`, `3c14cb1`, `9cca047`, `430b5f3`, `cf9dd71`, `c821546`,
`01fe6de`, `129d09e`, `18bf839`, `cb6b3e1`, `9629b1c`, `e2b112d`,
`a2ca200`, `77505a2`. App left running at `http://127.0.0.1:8090`
(browser ownership, epoch 13).

## What changed

- **Gate (R.16–R.17).** `worker/src/pi-extension/gate.ts` auto-allows
  simple read-only Bash diagnostics, bounded `getent hosts`/`ping`
  probes, `&&`/`;`/`|` read-only chains with `2>&1`/`>/dev/null`
  redirections and `head`/`tail`/`wc`/`grep`/`sort`/`uniq`/`cat`
  pipe filters, `cd` into allowed roots, reviewed Pi-hole/ssh_diag
  read-only subcommands, and `echo` with `$?`. Command substitution,
  writes, globs and non-read-only subcommands still require grants.
  Denials return actionable reasons to the model instead of opaque
  codes. `worker/src/runtime.ts` refreshes git checkouts and adds
  profile `skills`/`extensions`/`prompts`/`git` to allowed roots.
- **Runtime/egress.** Worker image: `python3`, pinned
  `@tobilu/qmd@2.8.3`, `iproute2`, `iputils-ping`. Egress gateway
  raw-CONNECT splices private-IP-pinned TLS service hosts
  (native default `pihole.home.arpa:443`).
- **Approvals (R.17).** Worker gate wait unified to 120s, extension
  fetch 130s; typed `deny` protocol op releases approval waits
  immediately on rejection.
- **UI (R.18).** Bash stdout preview inline by default (20 lines /
  1200 chars); per-model thinking levels from profile
  `thinkingLevelMap` through worker catalog → native engine →
  `useAgentSession` (default model: `low|medium|high|xhigh` only).
- **Sessions (R.19–R.20).** Archive checks queued/running tasks,
  not the sticky `busy` resume flag (was never cleared — resumed
  sessions 409ed forever). Worker unloads the active session via a
  fresh session before archiving. `completeBridgeCommand` stores up
  to 4 MiB (was 64 KiB): discovery for 289 sessions truncated JSON,
  leaving the sidebar permanently stale.

## Browser-verified (real profile, deployed app)

- `run whoami` → inline preview exactly `worker`, persisted after reload.
- Pi-hole: skill discovered, `SKILL.md` read, `pihole.py queries`
  executed via gate and returned the real network error — no
  approval waits. **Live results blocked by platform routing:**
  neither the worker nor the egress gateway can route to
  `192.168.0.121:443` from the Docker Desktop VM (default only via
  `192.168.32.1`); ICMP is also capability-blocked. This is a
  Docker Desktop LAN-isolation limitation, not a gate denial.
- `memory_search` (keyword) → real `MEMORY.md` Pi-hole entry
  reported correctly. QMD index: 26 files. Semantic/deep search
  needs embedding-model downloads blocked by egress (by design).
- Session deletion: create → complete → sidebar delete → confirm →
  DELETE 200, row gone from sidebar and API.
- Mobile (390×844): loads, no horizontal overflow, no page errors.
- Full `./scripts/verify.sh`: 329 control-plane, 83 web, 147 worker,
  19 egress, 15 relay tests pass; lint warnings only.

## Residual risks / follow-ups

- Pi-hole live results need a LAN route into the Docker Desktop VM
  (owner-managed networking) or an existing scoped SSH/API path;
  gate and skill execution are proven, network reachability is not.
- QMD semantic search unavailable offline (model download blocked);
  keyword search works.
- Wasted-inference measurement: before fix, Pi-hole attempts burned
  multiple 120s approval waits per turn; after fix, a single gate-
  allowed execution returns the real error in one tool call.
  Token/cost counters on tasks remain `null` (separate follow-up).
- `pi-worker-home` volume mount removed (EACCES on startup);
  worker-local HOME/QMD index is ephemeral and rebuilt by
  pi-memory on session start.
