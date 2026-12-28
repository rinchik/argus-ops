# Phase 9 · Shared profile and VPN pilot

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_09_TASKS.md) · [Progress index](README.md)

**Status:** native chat and SSH workflow passed. Credential isolation remains the single identified implementation defect before attaching live secrets. Proceed directly to the approved real-profile installation after the fix.

- Prerequisite: reopened Phase 4 integrated runtime gate and refreshed Phase 8 results.
- First remaining card: 09.1a4 (credential isolation only), then actual local installation and acceptance.
- Validation: full gate exit 0 (backend 340, web 50, worker 97, relay 16, egress 11; 8 skipped), both opt-in synthetic real-Pi integrations pass, `scripts/native-smoke.sh` PASS (actual native overlay), pilot and SSH smoke PASS, two-domain backup/restore and rollback rehearsals PASS.
- Deviations or blockers: real profile/memory/SSH compatibility and VPN access unproven by design; 09.1b–09.5 remain live-only. Docker address-pool exhaustion during pilot qualification was caused by orphaned native-smoke containers (cleanup missing `--env-file`); fixed in the smoke script. No Docker data was pruned by the agent.
- Independently testable MVP wiring completed in this card: browser file (read-only; mutations approval-gated/denied), manual terminal and staged media through the worker; exact-approved SSH commands from Pi chat; validated session cwd; two-domain backup/restore.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.

### Task: 09.1 — Controlled shared profile attachment

State: preflight tooling recorded; superseding owner scope and integration blocker below.

Files changed:

- `worker/src/manifest.ts` + `worker/test/manifest.test.ts`
  (pure manifest validation against the 03.7 policy)

Blocked: the operator must explicitly choose the native
profile, host Pi version, pinned worker image, approved
local endpoints, project roots, and VPN identity before
any real-profile attachment, backup, or pilot turn. No
real-profile mutation, mount, or content read was made.

Tests: manifest 2/2; verify:runner 57 passed.

Commit: 09.1 preflight tooling commit (this chunk).

Resume condition: operator supplies the choices above
and authorizes the X7 pause/backup procedure.

### Owner-approved pilot scope and preflight review

- Profile: standard `~/.pi/agent`. Use the existing local Ollama endpoint and read-only
  `/Volumes/Projects/workspace`. Discover and validate the exact endpoint and native Pi version
  during qualification. Do not write real configuration or replace memory.
- Deployment: a single Mac, with no existing production Argus instance to pause. Owner authorizes
  private backups after synthetic integration passes, with notice before closing Pi. Back up any
  existing Argus data and the shared profile before writable attachment. Existing VPN is an
  external prerequisite. Keep application access private and independently authenticated; verify
  09.4 using the owner's existing access.
- Source review found the worker production entry point defaulting to a fake process, the real
  RPC adapter sending a canned prompt, the relay entry point scheduling reconnect logs only, and
  the control plane composing legacy Pi/Discord without native dispatch dependencies. The pure
  manifest policy also rejected all `/Users` descendants, including the standard Pi profile.
- Phase 4 is reopened with focused cards 04.9a–04.9e. Passing module tests and image builds is
  insufficient for a working local launch. No personal profile content was read, mounted, or changed.
- Before 09.1, pass integrated synthetic Compose qualification and identify actual compatible memory
  stores. Private backup, real mount verification, handoff and pilot tests remain pending.

### SSH MVP scope amendment

Owner has chosen to reuse the existing passwordless SSH identities and server accounts for the
first local launch. Target-specific credentials, strict host verification and the existing approval
policy still apply. New per-server users and dedicated keys are a deferred continuous improvement.
The exact identity and server targets are resolved privately during 09.1/09.4; no credential values
or private key contents belong in this repository.

Added 09.0a–09.0b after the existing Phase 4/8 integration gates and before real profile attachment.
These are synthetic-only implementation and integration cards followed by the real, read-only SSH
acceptance check in 09.4. The current Phase 4 implementation order does not change. No host SSH
configuration, key, profile, server account or infrastructure was accessed or modified during this
planning update.

### Requalification checkpoint

The independent review of e54a740 confirms native transport and the synthetic smoke. The real
local-inference boundary still permits a prohibited management request in the synthetic fixture;
actual session discovery, approval and release/reacquire remain incomplete. The final Phase 4
acceptance cards 04.9e7a–c must finish before the existing 09.0a–b synthetic SSH tasks. No new
operator choices are required for this synthetic work. Stop before 09.1 real profile/key attachment.

### Final synthetic integration checkpoint

Reviewer `gpt-6.2-sol` (high reasoning, Codex) verified the default gate and SSH component smoke
at `630a30b`. Finish 09.0c1–c3 before using any personal profile or existing SSH key. The new
cards complete the real browser/native Pi/SSH workflow and correct the observed regression and
gateway-policy gap. Owner choices already recorded remain sufficient for synthetic work; the
real attachment and account/target verification belong to 09.1–09.5.

### Latest Pi and deployment preparation

Owner requests the latest stable security-patched Pi. The official
[latest release](https://github.com/earendil-works/pi/releases/latest) and
[npm package](https://www.npmjs.com/package/@earendil-works/pi-coding-agent?activeTab=versions)
identify 1.12.0 at this checkpoint. Release notes include the semver security fix
GHSA-rfgr-cjwv-66j6. Host version confirmed as 1.12.0 using a disposable agent directory.
Current repository pin remains 1.10.0; no host or repository runtime changes were made by Codex.
A disposable exact-pin 1.12.0 candidate passed all 495 standard tests (8 skipped) and both opt-in
real-Pi integrations. The local model must apply the reviewed pin and requalify the composed pilot.

09.1a1–a3 complete the exact reviewed upgrade and deployment readiness before the real 09.1b
attachment. A synthetic host Pi session demonstrated nested default storage that the current
worker's flat scan misses; actual private profile data was never accessed. The live owner scope
remains the previously approved Mac, standard Pi profile, current local Ollama, read-only workspace,
and existing selected SSH identities. No VPN or host configuration changes are needed.

### 09.1a1–a3 completion (2026-12-27)

State: done (synthetic only; real-profile attachment remains 09.1b).

- Pi pin upgraded to exactly 1.12.0 in all Dockerfile stages,
  preflight, and live docs (`e2b24f6`); tarball integrity
  recorded in the Dockerfile.
- Bounded recursive, symlink-safe session discovery shared by
  discover/resume/fork (`d798210`); runtime resources refresh
  on each ownership acquire, removing stale entries.
- Worker-authoritative `list_models`, `list_resources`,
  `list_memory`, `update_memory` ops (`42dfdac`, `7e8d46c`);
  browser selector/inventory/memory views no longer depend on
  controller-side profile access.
- Per-target SSH diagnostics + exact-approved commands,
  execution-point lease/active-run recheck, and redacted
  bridge responses (`f100cbb`).
- `compose.native.yaml` + `docker/native.env.example`,
  `preflight.sh --native`, `check-native-config.sh`, and
  staged backup rehearsal (`bea8264`).

Validation (all on Pi 1.12.0, synthetic data only):

- `./scripts/verify.sh` exit 0: 340 backend, 50 web, 91
  worker, 16 relay, 11 egress (8 skipped).
- `scripts/pilot-smoke.sh` PASS (native acquire → chat →
  memory → SSH health/approved command → release/reacquire).
- `scripts/ssh-smoke.sh` PASS; `scripts/check-native-config.sh`
  PASS; `scripts/preflight.sh --native` passes on a dummy
  fixture and fails closed on a missing worker key;
  staged backup/restore rehearsal PASS.
- Opt-in real-Pi integrations PASS: pi-live 6/6,
  native-pipeline 1/1, approval-handoff 1/1
  (`pretest:integration` fix in `4acd75a`).

Residual / next: 09.1b owner-controlled real attachment
(backup with CLI/worker stopped, owner-selected SSH identity,
real profile mounts, VPN ingress) — do not start until the
owner gives notice and explicit authorization. No real
profile, credential, or infrastructure was touched.

### 09.1a4 — Native deployment qualification (2026-12-27/28)

State: done (synthetic only; real-profile attachment remains 09.1b).

Files changed (by commit):

- `a1b5b27` compose.native.yaml, docker/native.env.example, .dockerignore, scripts/check-native-config.sh, scripts/preflight.sh — per-service cert subdir mounts, worker fingerprint + memory/cwd wiring, egress CONNECT allowlist, project-name preservation, build-context exclusion, real-fingerprint check assertions.
- `6d3a280` worker/src/pi-extension/gate.ts, worker/test/gate.test.ts — deny /ssh/keys, /run/certs, /pi-fence, /pi-journal, fence and token names.
- `56d1c7f` worker/src/cwd-policy.ts, session-discovery.ts, config.ts, runtime.ts, pi-rpc.ts, session-registry.ts, worker/test/cwd-policy.test.ts — validated project cwd, bounded header reads, header-id/symlink-validated session resolution.
- `cf78a43` worker/src/pi-rpc.ts, pi-extension/argus-ssh.ts — probe=command from Pi chat with live ownership recheck; worker enforces byte-identical approvedCommands.
- `b287dcf` scripts/backup.sh, restore.sh, backup-rehearsal.sh — two-domain backup/restore with ARGUS_SERVICES_STOPPED barrier and stale-file replacement.
- `ab2badf` shared/runner-protocol envelope, worker execution-server/runtime, src/pi/native-engine.ts, native file/terminal/media routes, src/app.ts — browser file/terminal/media through the worker.
- `69602a7`, `34912f6` scripts/native-smoke.sh (actual native overlay qualification), pilot workspace isolation, executable rollback rehearsal.
- Relay startup retry (`relay/src/runtime.ts`): registration retries until the bridge is up (EAI_AGAIN/ECONNREFUSED no longer exits the relay).

Acceptance: actual `compose.yaml` + `compose.native.yaml` starts with synthetic inputs; v2 login + CSRF + cross-origin denial; worker reaches listening state (fingerprint/TLS/manifest/fence); worker-authoritative model list and session discovery without native-id leakage; SSH exact-approved commands denied unless byte-identical; history volume preserved by project name; two-domain backup/restore and rollback prove exact synthetic recovery.

Tests: `./scripts/verify.sh` exit 0 — backend 340, web 50, worker 97, relay 16, egress 11 (8 skipped). Opt-in native-pipeline and approval-handoff integrations 2/2. `scripts/native-smoke.sh` PASS (twice), `scripts/pilot-smoke.sh` PASS, `scripts/ssh-smoke.sh` PASS, `scripts/check-native-config.sh` PASS, `scripts/backup-rehearsal.sh` and `scripts/rollback-rehearsal.sh` PASS.

Security: identity separation and key modes asserted at render/preflight; credential paths denied at the tool gate; session cwd fail-closed when an allowlist is configured; file mutations approval-gated/denied; no real profile, credential or infrastructure touched. Docker capacity: pilot initially failed on exhausted Docker address pools from orphaned smoke containers (not disk); orphan cleanup fixed the smoke script's missing `--env-file` in `down`; no unrelated Docker data pruned.

Residual / next: 09.1b owner-controlled real attachment (backup with CLI/worker stopped, owner-selected SSH identity, real profile mounts, VPN ingress) — do not start until the owner gives notice and explicit authorization. Remaining live-only: 09.2–09.5. File write/move/delete approval channel is the one deferred mutation path.

### Independent deployment verification at `c3841f4`

Reviewer `gpt-6.2-sol` (high reasoning, Codex). The official [latest Pi release](https://github.com/earendil-works/pi/releases/latest)
still resolves to 1.12.0. All three Dockerfile pins and the test container version now match.

- Isolated `verify.sh` completed exit 0: backend 340, web 50, worker 91, relay 16,
  egress 11; eight skipped. Both opt-in synthetic native-pipeline and approval-handoff
  integrations passed. The legacy pi-live test uses real host Ollama and was not rerun.
- Reviewed the remaining smoke commands using an independently archived checkout with the base
  workspace bind replaced by a staged synthetic fixture. SSH smoke and backup rehearsal passed.
  The native config check passed, but the actual native worker started from the same disposable
  inputs exited with the required fingerprint-allowlist error. Rendered config mounted the entire
  certificate directory into the control plane, worker and relay; the worker never received the
  required fingerprint configuration. The new Compose project would create a separate data volume;
  Docker volume inventory confirms the existing `argus-ops_argus-data` volume is present.
- Native pilot startup reached healthy controller, then `Store.recordBridgeHeartbeat` failed
  with SQLite `database or disk is full`. The isolated pilot exited 7 and cleaned up its containers.
  Docker VM filesystem reported 149G used, 778M available, 100% utilization after cleanup. No Docker
  images, build caches, unrelated volumes or owner data were pruned. Pilot qualification must be
  repeated once the VM has adequate space; do not interpret this infrastructure failure as a
  regression in the synthetic chat code.
- Static review also confirmed the mismatched manifest/actual mount paths, no native configured
  memory provider, Pi cwd fixed to sessions, resource refresh before first lease, `/ssh` missing
  live lease/run checks and unable to accept an exact-approved command from the Pi extension,
  credential paths accessible to auto-allowed file tools, and incomplete private backup/restore.
  Card 09.1a4 records the specific fixes and observable end-to-end acceptance checks. A successful
  synthetic run must use the actual native deployment configuration, not a parallel pilot-only
  topology. No runtime code, real profile, SSH credentials or infrastructure were touched by Codex.

### Independent launch checkpoint at `79295a6`

Reviewer `gpt-6.2-sol` (high reasoning, Codex). The container reports 1.12.0, still the
[latest stable Pi release](https://github.com/earendil-works/pi/releases/latest). Full gate passed
with 514 standard tests (8 skipped), and both opt-in synthetic native integrations passed. Actual
native smoke passed startup, login, model-list and session-list assertions. Pilot smoke, SSH smoke,
native config check, backup rehearsal and rollback rehearsal also passed independently.

Two focused synthetic tests exposed a deployment gap and verified a candidate network correction:

- A disposable fake model bound to a random Mac loopback port responded successfully on the host.
  A container on the native gateway's internal-only network with the same host-gateway mapping
  got `ENETUNREACH`. Native smoke currently skips all inference and SSH. An isolated variant with
  a second non-internal network attached only to the real `pi-egress` image proved scoped model
  requests succeed through the gateway, direct worker-to-host traffic fails, and model-management
  requests are denied. No real Ollama or infrastructure was contacted. The SSH client still has
  no routed path from its internal-only worker, and the HTTP CONNECT gateway parses model HTTP
  requests rather than transporting SSH.
- The built worker's tool gate denied literal `/run/certs/worker/worker.key` but returned `allow`
  for `/run/./certs/worker/worker.key`, `/ssh/./keys/synthetic` and `/proc/self/environ`. Only
  authorization decisions were inspected; no private key or other file was read. The model/SSH
  credential boundary must be enforced before mounting actual credentials.
- Actual native default mounts still differ from host cwd strings stored in native Pi sessions.
  The focused acceptance continuation in 09.1a4 requires actual deployment chat and SSH with
  synthetic host-reachable endpoints, canonical path compatibility, credential isolation, and
  safe backup/restore. No additional product features are required for this checkpoint.

Prior owner-authorized Docker cache/dangling-image cleanup left 115 GiB available in Docker's
VM, preserving all 67 tagged image references and all 30 volumes. Real-profile attachment remains
pending. No runtime changes, actual profile or credential access, or live infrastructure changes by
Codex in this review.

### 09.1a4 completion — native deployment qualification (synthetic only)

Implemented and closed at `2c9e523` (continuing from `f6c899c`). All proof used disposable
synthetic fixtures (fake model, synthetic sshd, synthetic profile); no real profile, Ollama,
credentials or infrastructure were touched.

- Gateway-only `uplink` network (non-internal) joined only by `pi-egress`; worker stays on
  internal `execution`/`worker-egress`. HTTP-inspected authorities take precedence; raw TCP
  CONNECT splices are allowed only for exact `EGRESS_ALLOWED_SSH_HOSTS` host:port pairs.
  Worker-side SSH `ProxyCommand` tunnel (`worker/src/ssh-proxy.ts`) keeps credentials in the
  worker probe runner, never in Pi.
- Worker runtime rewrites host-loopback provider `baseUrl`s to the gateway host only for
  allowlisted `WORKER_PROVIDER_ENDPOINTS`, in the worker-local agent-dir copy only.
- Tool gate canonicalizes paths (dot segments, double slashes, `..`, percent-encoding, `~`,
  symlink resolution) and denies credential roots (`/run/certs`, `/ssh/keys`, `/pi-fence`,
  `/pi-journal`, `/proc`, `/sys`), secrets, the Docker socket, private-key paths, and
  `env`/`printenv`/secret environment names; `/ssh/targets.json` is the sole readable SSH
  metadata exception.
- Missing requested session IDs reject with `requested session not found` instead of silently
  starting a new session; fresh turns omit `sessionId` and the runner protocol schema now
  accepts omission. Workspace mount target, `WORKER_PI_CWD` and allowed cwds derive from
  `ARGUS_WORKSPACE_CONTAINER` (default `/workspace`) for canonical host-path continuity.
  Runtime agent dir refreshes after first ownership/fence verification.
- `scripts/native-smoke.sh` now proves the full flow through actual `compose.yaml` +
  `compose.native.yaml` (`--profile bridge`): v2 login/origin enforcement, ownership,
  worker-authoritative model/session discovery, resuming a nested
  `/Volumes/Projects/workspace` session (stored and new turns), SSH health and
  exact-approved commands from chat, denial of unapproved commands and credential aliases,
  approval/denied `/v1/ssh/diagnostics`, missing-session `404`, and direct/management/
  undeclared-tunnel network denials.

Validation (all synthetic): `./scripts/verify.sh` PASS; `scripts/native-smoke.sh` PASS;
`scripts/pilot-smoke.sh` PASS; `scripts/ssh-smoke.sh` PASS; `scripts/backup-rehearsal.sh`
PASS; `scripts/rollback-rehearsal.sh` PASS; `scripts/check-native-config.sh` PASS.
`scripts/preflight.sh` correctly fails without owner `.env` configuration — that is the
expected 09.1b entry gate, not a defect.

Residual risks / next: real-profile attachment (09.1b) remains owner-controlled and
unstarted: real Pi profile/extension storage compatibility, live Ollama endpoint, owner SSH
scope, and VPN/TLS deployment are still unverified. File write/move/delete remain
approval-gated/denied in the worker gate.

### Independent native verification at `a9ec648`

Reviewer `gpt-6.2-sol` (high reasoning, Codex). Pi reports 1.12.0 and remains the
[latest stable upstream release](https://github.com/earendil-works/pi/releases/latest).
The standard gate passed with 523 tests (8 skipped). Both `native-smoke.sh` and
`check-native-config.sh` passed independently. The full native smoke now proves actual
deployment chat, host-reachable synthetic local inference and SSH, nested session continuation,
rejecting missing sessions, v2 login and negative network checks. This closes the previous routing
and functional deployment blocker.

Two opt-in native integration tests failed at their first submit because they still send a
nonexistent placeholder session ID. The new behavior rejects that ID as intended. The test
fixtures need to send no session ID for a fresh turn and retain the real-header continuation.
In a disposable checkout the reviewer changed only the two test helpers: made the native-pipeline
session ID optional and omitted the placeholder from approval-handoff. Both opt-in integrations
then passed (2/2) through the isolated Compose wrapper. No runtime work is required for that fix.

The earlier credential alias probes now deny. The built worker gate still returns `allow` for
recursive `grep` of `/run` or `/ssh`, and for `read` of `/pi-profile/auth.json`. The disposable
native worker execution UID could read its synthetic TLS and SSH key files; recursive grep of
those allowed parents found each key. Only boolean results were inspected. No contents of any key
or profile file were printed. The relevant acceptance still fails for credential isolation; the
existing card records the two precise remaining implementation items, without adding a phase.

Metadata-only owner-profile preflight confirmed the selected standard directory, session and
resource directories, configuration files, and workspace exist. The actual memory store must be
adapted using its real extension/storage format; the example synthetic JSON filename is absent.
Existing credential-bearing configuration and resource symlinks require scoped private review at
09.1b, preserving the authoritative data. No profile content, real SSH identity, inference endpoint
or infrastructure was accessed or changed. No real mounts or deployment were started.

### Owner-directed barrier cleanup

The owner's global preference is now also included in repository instructions. The active Phase 9
card file is condensed to the remaining launch work. Previous detailed implementation and verification
records remain in the history of this track. No mandatory reviewer handoff, VPN configuration/test,
per-card stop, fixed retry cap or diagnostic preflight is required for local app use. Existing
authorization covers the selected profile, local model, workspace and private backup.

Removed the `/v1/ready` aggregate endpoint and unused frontend client. Individual service status
remains in the existing overview/stream for statistics and troubleshooting. Native chat exposes
profile acquisition without waiting on connectivity or optional model/session discovery; it refreshes
resources after acquisition, supports the existing Pi default model and avoids duplicate full-profile
discovery on every send. CLI handoff uses the durable clean-release journal and atomic fence without
a redundant prompt or stopping an already-drained worker service. A normal CLI-held fence no longer
poisons the controller as uncertain when a browser acquisition is attempted. Obsolete fresh-session
test fixture IDs are corrected.

Validated the changed runtime using the existing isolated Compose workflow: backend 338 passed
(8 skipped), web 50, worker 104, relay 16, egress 13; both opt-in native integrations passed. The
remaining affected backend tests (15) and disposable CLI handoff passed after the final small
backend/hand-off edits. Reuse these results for unchanged code. No actual profile or infrastructure
was changed. Glimmer should complete the specific credential boundary defect and the already
authorized real local application setup; do not restart synthetic development phases.
