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

### Task: 08.2 — Attack surface suite

State: done

Files changed:

- `test/attack-surface.test.ts` (unauthenticated reads,
  legacy bearer in v2, Host rebinding 421, CSRF on
  mutations, forged handles, cross-origin login)

Acceptance: no unauthorized effect or data leak in the
covered surfaces. Documented residual risk: same-user
extension code runs with worker authority (04.6/04.7);
live enrollment remains blocked until 09.x gates pass.

Tests: attack-surface 3/3; full ./scripts/verify.sh exit 0.

Commit: 08.2 attack surface commit (this chunk).

Next: 08.3 — Failure, capacity and session tests.

### Task: 08.3 — Failure, capacity and session tests

State: done

Files changed:

- `test/load-recovery.test.ts` (duplicate-enqueue digest
  dedup, single-claimant race, bounded event polling,
  duplicate analytics applies)

Acceptance: no unsafe retry (duplicates are digest
dedup, never re-executed); single claimant per command;
polling bounded; queue stays consistent.

Tests: load-recovery 4/4; full ./scripts/verify.sh exit 0.

Commit: 08.3 load/recovery commit (this chunk).

Next: 08.4 — History and rollback rehearsal.

### Task: 08.4 — History and rollback rehearsal

State: done (in-process rehearsal; Compose pilot blocked)

Files changed:

- `test/rollback-rehearsal.test.ts` (backup -> pilot
  writes -> restore -> byte-identical hash + row state)
- `scripts/rollback-rehearsal.sh` (operator steps)

Acceptance: rollback restores the pre-upgrade database
exactly; pilot writes do not leak into the restored
state; no replay.

Blocked: the full disposable-Compose pilot with an old
image, media, and an uncertain dispatch needs a live
Compose run against synthetic fixtures (deferred to the
08.5 report as a live-only item).

Tests: rollback-rehearsal 1/1; full ./scripts/verify.sh
exit 0.

Commit: 08.4 rollback commit (this chunk).

Next: 08.5 — Qualification report.

### Task: 08.5 — Qualification report

State: done

Files changed:

- `progress/artifacts/phase-8/RELEASE_CANDIDATE_REPORT.md`

Acceptance: earlier results linked once per case; live-
only blockers (V02/F18, resource parity, Discord removal)
explicitly pending; no production access, no premature
go/no-go.

Tests: report only; full ./scripts/verify.sh exit 0.

Commit: 08.5 qualification report commit (this chunk).

Next: 08.6 — Clean Compose delivery and go/no-go.

### Task: 08.6 — Clean Compose delivery and go/no-go

State: done (synthetic GO, production NO-GO)

Files changed:

- `progress/artifacts/phase-8/RELEASE_CANDIDATE_REPORT.md`
  (delivery decision recorded)

Acceptance: worker/relay/egress images build clean and
run disabled by default; decision recorded once with
remaining live checks and operator scope.

Tests: docker build --target worker|relay|egress exit 0;
full ./scripts/verify.sh exit 0.

Commit: 08.6 delivery decision commit (this chunk).

Next: Phase 8 closeout.

## Phase 8 complete

Cards: 08.1–08.6 — all done in small validated commits.

Decision: synthetic delivery GO; production cutover
NO-GO pending live-only blockers (memory engine, CLI
round-trip, VPN ingress, browser evidence, Discord
removal). See RELEASE_CANDIDATE_REPORT.md.

Final gate at close: ./scripts/verify.sh exit 0 — backend
321 passed / 6 skipped, web 47 passed, runner 55 passed.

Next: Phase 9 — Shared profile pilot (operator live scope;
most cards require owner-approved live checks).

## Evidence refresh (2026-12-27, 09.0c close)

Phase 8 synthetic evidence still stands; the native
pipeline was re-qualified end to end after 09.0c:

- `./scripts/verify.sh` exit 0 (backend 338, web 50,
  worker 80, relay 16, egress 16 passed).
- `scripts/pilot-smoke.sh` PASS (real Compose entry
  points, pinned Pi 1.10, synthetic model/SSH).
- `scripts/ssh-smoke.sh` PASS.
- Opt-in real-Pi integration tests: native-pipeline
  1/1, approval-handoff 1/1.
- `scripts/backup-rehearsal.sh` PASS.

Live-only blockers unchanged: 09.1–09.5 and Phase 10
cutover require owner profile, VPN and real SSH.

### Independent synthetic verification checkpoint (7527583)

Standard isolated verification passed (495 tests, 8 skipped), both opt-in Pi integration tests
passed, and native/SSH/backup smoke scripts passed from a disposable source checkout with a staged
synthetic workspace. A review-only candidate using exact Pi 1.12.0 also passed the full standard
suite and both real Pi integration tests. The repository pin remains 1.10.0; upgrade is assigned in
09.1a1. Deployable private native configuration and actual profile/SSH compatibility still require
09.1a1–a3 before owner attachment. No private data was used in this review.
