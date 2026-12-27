# Phase 9 · Shared profile and VPN pilot

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_09_TASKS.md) · [Progress index](README.md)

**Status:** 09.1a1–a3 complete (synthetic); awaiting owner-controlled 09.1b real attachment.

- Prerequisite: reopened Phase 4 integrated runtime gate and refreshed Phase 8 results.
- First remaining card: 09.1b (owner-controlled real attachment; requires owner notice + authorization).
- Validation: full gate, pilot, SSH smoke, native config/preflight, backup rehearsal and all opt-in real-Pi integrations pass on Pi 1.12.0 (see 09.1a1–a3 completion record below).
- Deviations or blockers: real profile/memory/SSH compatibility and VPN access unproven by design; 09.1b–09.5 remain live-only.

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
