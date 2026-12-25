# Phase 4 · Containerized Pi execution and safety gates

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_04_TASKS.md) · [Progress index](README.md)

**Status:** in progress. 04.1 done; next card 04.2.

- Prerequisite: Phase 3 complete.
- First card: 04.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: none recorded; do not infer implementation or parity from the plan.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.

### Task: 04.1 — Compatible container Pi adapter

State: done

Files changed:

- `worker/src/pi-rpc.ts` (PiRpcProcess), `worker/test/pi-process.test.ts`,
  `worker/test/fixtures/fake-pi.mjs`
- `shared/runner-protocol/src/framing.ts` (shared LF framer),
  `src/pi/framing.ts` (re-export)
- `docs/decisions/ADR-0029-pi-container-adapter.md`

Acceptance: structured argv with explicit profile/session
paths, --offline/--approve, no --no-session, minimal env,
bounded stderr, readiness, signals; U+2028 + split-line
framing proven against a synthetic fixture.

Tests: worker pi-process 2/2; verify:runner 18 passed; full
./scripts/verify.sh exit 0.

Security: no real Pi spawn in tests; fake secrets absent;
no host env passthrough.

Commit: 04.1 adapter commit (this chunk).

Next: 04.2 — Session registry and ownership.

### Task: 04.2 — Session registry and ownership

State: done

Files changed:

- `worker/src/session-registry.ts`, `src/sessions/file-registry.ts`
  (1.x `src/sessions/manager.ts` preserved), `test/session-manager.test.ts`,
  `worker/test/session-registry.test.ts`

Acceptance: stable IDs from session headers; list/new/resume/
fork; explicit owner-token locks (no mtime claims); one
active turn per session; idle exit preserves history files.

Tests: session-manager 4/4; full ./scripts/verify.sh exit 0.

Security: synthetic temp dirs only; no real profile read.

Commit: 04.2 session registry commit (this chunk).

Next: 04.3 — Local provider policy.
