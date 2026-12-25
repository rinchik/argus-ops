# Phase 3 · Containerized Pi worker and typed bridge

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_03_TASKS.md) · [Progress index](README.md)

**Status:** in progress. 03.1 done; next card 03.2.

## Task completion records

### Task: 03.1 — Versioned protocol

State: done

Files changed:

- `shared/runner-protocol/` (package.json, tsconfig.json,
  `src/limits.ts`, `src/envelope.ts`, `src/validation.ts`,
  `src/fixtures.ts`, `src/index.ts`)
- `test/runner-protocol.test.ts`

Acceptance: versioned discriminated request/response/event
schemas for register/discover/submit/abort/events; standalone
per-operation responses; size limits enforced before parsing;
unknown fields rejected; digest format and strictly
increasing cursors validated; Unicode round-trips. No fs/exec
imports (asserted by test). No handlers enabled.

Tests: runner-protocol.test.ts 7/7; full ./scripts/verify.sh
exit 0 (backend 247 passed / 6 skipped, web 43 passed).

Security: strict parsing; oversized payloads rejected on byte
length; no untrusted code executed.

Commit: 03.1 protocol commit (this chunk).

Next: 03.2 — Worker package scaffold.
