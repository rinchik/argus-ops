# Phase 5 · Live sessions, chat, resources and memory

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_05_TASKS.md) · [Progress index](README.md)

**Status:** in progress. 05.1 done; next card 05.1a.

- Prerequisite: Phase 4 complete.
- First card: 05.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: none recorded; do not infer implementation or parity from the plan.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.

### Task: 05.1 — Native session mapping and API

State: done

Files changed:

- `src/db/migrations.ts` (v8 native_sessions), `src/db/store.ts`
  (mapping CRUD, busy, rename)
- `src/sessions/native-refs.ts` (opaque refs),
  `src/api/routes/native-sessions.ts` (list/read/create/
  resume/fork/rename)
- `test/native-sessions-api.test.ts`

Acceptance: opaque refs only; project-scope pagination;
busy resume denied (409); unknown refs 404; fork preserves
lineage; mapping survives restart and reads message counts
from native session files.

Tests: native-sessions-api 2/2; full ./scripts/verify.sh
exit 0.

Security: native ids/paths never exposed to clients.

Commit: 05.1 native sessions commit (this chunk).

Next: 05.1a — Worker artifact transport prerequisite.
