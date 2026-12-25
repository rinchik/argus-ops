# Phase 8 · Security and resilience qualification

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_08_TASKS.md) · [Progress index](README.md)

**Status:** in progress (08.1 done).

- Prerequisite: Phase 7 complete.
- First card: 08.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: none recorded; do not infer implementation or parity from the plan.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.


### Task: 08.1 — Final source and dependency audit

State: done

Files changed:

- `progress/artifacts/phase-8/SUPPLY_CHAIN_REPORT.md`

Acceptance: root/web locks unchanged since 00.5; only
first-party packages + zod added; all installs use
--ignore-scripts; Pi pinned 1.10.0. Residual risks
recorded (unsigned upstream tag, no offline rebuild proof).

Tests: audit by lock diff + manifest inspection; full
./scripts/verify.sh exit 0.

Commit: 08.1 supply-chain audit commit (this chunk).

Next: 08.2 — Attack surface suite.
