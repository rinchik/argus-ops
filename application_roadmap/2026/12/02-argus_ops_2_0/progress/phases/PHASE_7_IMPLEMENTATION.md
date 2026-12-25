# Phase 7 · Durable Argus history and operations

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_07_TASKS.md) · [Progress index](README.md)

**Status:** in progress (07.1 done).

- Prerequisite: Phase 6 complete.
- First card: 07.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: none recorded; do not infer implementation or parity from the plan.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.

### Task: 07.1 — Legacy migration preservation

State: done

Files changed:

- `test/migration-preservation.test.ts` (deterministic v2
  fixture built from MIGRATIONS 1-2, then upgraded to v9)

Acceptance: legacy task/message rows preserved exactly
(status, tokens, model, content); migrations 3-9 apply
once; foreign_key_check clean; second run idempotent.

Tests: migration-preservation 1/1; full
./scripts/verify.sh exit 0.

Commit: 07.1 migration preservation commit (this chunk).

Next: 07.2 — Event projection and analytics correctness.

### Task: 07.2 — Event projection and analytics correctness

State: done

Files changed:

- `src/pi/analytics.ts` (epoch-independent dedup by
  worker/run/sequence; per-message usage replacement,
  never session-total summation)
- `test/native-analytics.test.ts`

Acceptance: reconnect replays (new epoch, same sequence)
do not double-count; cumulative usage snapshots for one
message id count once.

Tests: native-analytics 2/2; full ./scripts/verify.sh
exit 0.

Commit: 07.2 analytics commit (this chunk).

Next: 07.3 — next card in PHASE_07_TASKS.md.

### Task: 07.3 — Dashboard and audit integration

State: done

Files changed:

- `src/api/server.ts` (GET /v1/dashboard aggregate:
  runner status, overview, native sessions, pending
  approvals, native/legacy attribution)
- `src/db/store.ts` (countPendingApprovals,
  countNativeSessions)
- `test/dashboard-api.test.ts`

Acceptance: old overview stats preserved; runner status
and approval counts visible; attribution split by
pi_session_id presence.

Tests: dashboard-api 1/1; full ./scripts/verify.sh exit 0.

Commit: 07.3 dashboard commit (this chunk).

Next: 07.4 — Native history projection/read access.

### Task: 07.4 — Native history projection/read access

State: done

Files changed:

- `src/api/routes/native-sessions.ts` (history with
  unknown-usage labeling; link-task binding)
- `web/src/features/chat/HistoryView.tsx`
- `test/native-history.test.ts`

Acceptance: historical sessions readable after restart;
task links to the same native turn; usage never
fabricated or merged into Argus aggregates; no native
files duplicated into SQLite.

Tests: native-history 1/1; full ./scripts/verify.sh exit 0.

Commit: 07.4 history commit (this chunk).

Next: 07.5 — Infrastructure operations workflow.

### Task: 07.5 — Infrastructure operations workflow

State: done

Files changed:

- `src/ops/diagnostics.ts` (read-only HTTP probe and
  bounded log tail), `src/ops/maintenance.ts` (exact
  target/action approval, audited once)
- `src/api/routes/ops.ts`
- `docs/runbook.md` section 6
- `test/infrastructure-ops.test.ts`

Acceptance: diagnostics never write; denied maintenance
has zero effects; exact approval applies once with an
audit entry.

Tests: infrastructure-ops 2/2; full ./scripts/verify.sh
exit 0.

Commit: 07.5 ops commit (this chunk).

Next: Phase 7 closeout.

## Phase 7 complete

Cards: 07.1–07.5 — all done in small validated commits.

Delivered: verified v2→v9 migration preservation (07.1),
epoch-independent event projection/analytics (07.2),
dashboard aggregate (07.3), native history projection
with task linking (07.4), and read-only diagnostics with
exact-approval maintenance (07.5).

Open gaps carried forward: real memory parity (09.3),
live CLI round-trip, browser screenshot evidence, Pi
version drift, custom TUI/side chat (06.6).

Final gate at close: ./scripts/verify.sh exit 0 — backend
313 passed / 6 skipped, web 47 passed, runner 55 passed.

Next: Phase 8 — Discord retirement (08.1 onward).
