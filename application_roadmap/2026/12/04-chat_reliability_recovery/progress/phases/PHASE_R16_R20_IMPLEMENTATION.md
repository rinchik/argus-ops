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

## Follow-up completion (2026-12-31)

- **Pi-hole connectivity resolved**: the real blocker was an abandoned
  pilot Docker network (`argus-ops-pilot-92820_model`, `192.168.0.0/20`)
  overlapping the LAN. Removing it restored egress-gateway reachability
  to `192.168.0.121:443`. Browser acceptance: "Give me the latest 10
  blocked queries in Pi-hole" returns 10 real GRAVITY-blocked records
  (IDs 30439108–30439123) in one turn. All pilot/ssh-smoke networks are
  now pinned to TEST-NET-2 `/28` blocks (`8eb946c`), and smoke
  teardown removes containers before networks.
- **Token accounting (R.18)**: per-round Pi usage now flows
  `pi-rpc` → `run.message_end` → native-engine `message_end` → task
  manager (summed). Browser-verified: `input_tokens=12414`,
  `output_tokens=29`, `cache_read_tokens=288`.
- **Approval UI (R.17)**: pi-web had no approval surface. Added
  `ApprovalBanner` + `usePendingApprovals` polling `/v1/approvals`.
  Browser-verified approve (file created), deny (not executed,
  immediate release), approval after 35s delay, and Stop-during-
  approval (cancelled, no banner after reload).
- **Gate fix for approvals**: out-of-root writes were hard-denied as
  `credential-path` before the grant check, so approvals could never
  appear. Secret paths stay hard-denied; reads stay root-scoped;
  mutating calls now reach the approval flow (`f32fe35`).
- **Deterministic retry damping**: gate server fails fast on the
  third identical `grant-invalid` denial per run (`repeated-denial`,
  `02d942d`) instead of another 120s wait.
- **Final gate**: `./scripts/verify.sh` exit 0 — 85 web, 148 worker,
  19 egress, 15 relay tests pass. App left running at
  `http://127.0.0.1:8090`. Nothing pushed.

## Residual risks / follow-ups

- QMD semantic search unavailable offline (model download blocked);
  keyword search works.
- `pi-worker-home` volume mount removed (EACCES on startup);
  worker-local HOME/QMD index is ephemeral and rebuilt by
  pi-memory on session start.
- Stale pending approval rows from cancelled runs linger until
  their 120s expiry; the banner filters expired rows, but rows
  are not actively expired server-side.

## Original residual risks (superseded 2026-12-31)

- Pi-hole live results needed a LAN route into the Docker Desktop
  VM; gate and skill execution were proven, reachability was not.
  Resolved: abandoned pilot network overlapped the LAN.
- Wasted-inference measurement was qualitative only; token/cost
  counters on tasks remained `null`. Resolved: per-round usage is
  now summed onto tasks (see Follow-up completion).
