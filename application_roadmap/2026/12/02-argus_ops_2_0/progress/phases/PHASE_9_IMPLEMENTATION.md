# Phase 9 · Shared profile and VPN pilot

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_09_TASKS.md) · [Progress index](README.md)

**Status:** blocked on operator choices (09.1 preflight tooling done).

- Prerequisite: Phase 8 complete.
- First card: 09.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: none recorded; do not infer implementation or parity from the plan.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.


### Task: 09.1 — Controlled shared profile attachment

State: blocked on operator (preflight tooling done)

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
