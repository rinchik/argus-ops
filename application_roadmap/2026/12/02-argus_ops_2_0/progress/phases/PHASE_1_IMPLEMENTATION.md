# Phase 1 · Independent frontend foundation

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_01_TASKS.md) · [Progress index](README.md)

**Status:** in progress. Card 01.1 done; next card 01.2.

## Current checkpoint

01.1 scaffold is complete (mock-only ports). Next single action:
01.2 — port shell/sidebar and routing using reviewed
presentational pieces only; existing management routes must stay
functional.

- Prerequisite: Phase 0 complete (met).
- First card remaining: 01.2.
- Validation: full gate passes (see 01.1 record below).
- Deviations or blockers: none. No upstream UI files adopted yet.

## Task completion records

### Task: 01.1 — Typed frontend port scaffold

State: done

Files changed:

- `web/src/api/native-types.ts` (native view models)
- `web/src/api/client.ts` (`NativeClient` contract, additive)
- `web/src/features/chat/chat-port.ts` (`ChatPort` +
  `createMockChatPort` with synthetic fixtures)
- `web/src/features/workspace/workspace-port.ts`
  (`WorkspacePort` + `createMockWorkspacePort`)
- `web/src/features/chat/chat-contract.test.ts` (7 tests)
- `third_party/pi-web/PROVENANCE.md` (01.1 adoption log: none)

Acceptance: view models for projects, sessions, messages, models,
resources, tools, and stream states; mock ports serve
deterministic synthetic data, report unavailable states, emit
synthetic streams, and never call fetch. Existing routes and
Chat/Overview tests untouched and passing. No upstream `/api/*`,
host API, or server import. No upstream UI files adopted.

Tests: focused web test 7/7; web typecheck and lint pass (2
pre-existing warnings); full `./scripts/verify.sh` exit 0
(backend 213 passed / 6 skipped, web 27 passed).

Security: synthetic fixtures only; mock ports do no network or
profile access.

Deviation / remaining risk: none. Live bridge implementation is
phases 3–5; this scaffold is mock-only by design.

Commit: 01.1 scaffold commit (this chunk).

Next: 01.2 — port shell/sidebar and routing.
