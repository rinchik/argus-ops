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

### Task: 05.1a — Worker artifact transport prerequisite

State: done

Files changed:

- `shared/runner-protocol/src/artifacts.ts` (scoped init/
  chunk schemas + limits)
- `src/bridge/artifacts.ts` (ArtifactTransferManager:
  bounded staging, idempotent retries, hash-verified
  atomic publish into MediaStore)
- `worker/src/artifact-transfer.ts` (WorkerArtifactStager),
  `worker/src/execution-server.ts` (/artifacts/chunk)
- `relay/src/execution-client.ts` (uploadArtifactChunk)
- `test/bridge-artifacts.test.ts`, `worker/test/artifact-transfer.test.ts`

Acceptance: verified bytes publish atomically; wrong scope,
hash mismatch, duplicate/conflicting handling, expiry, and
restart cleanup all safe. No base64 in events (mTLS body
only).

Tests: bridge-artifacts 3/3, worker artifact-transfer 2/2;
verify:runner 44 passed; full ./scripts/verify.sh exit 0.

Commit: 05.1a artifact transport commit (this chunk).

Next: 05.2 — Bind every chat turn to native session.

### Task: 05.2 — Bind every chat turn to native session

State: done

Files changed:

- `src/db/migrations.ts` (v9 task_idempotency), `src/db/store.ts`
  (idempotency + setTaskPiSessionId)
- `src/ingest/native-dispatch.ts` (NativeDispatch, turn
  classification), `src/api/server.ts` (nativeSessionRef
  branch in POST /v1/tasks)
- `test/native-dispatch.test.ts`

Acceptance: native turns bind pi_session_id and are
idempotent by key; offline or CLI-owned profiles reject
with 503; steer/follow-up/auxiliary classification; 1.x
path untouched without a native ref.

Tests: native-dispatch 3/3; full ./scripts/verify.sh exit 0.

Commit: 05.2 native dispatch commit (this chunk).

Next: 05.3 — Streaming and session navigation.

### Task: 05.3 — Streaming and session navigation

State: done

Files changed:

- `src/api/routes/native-stream.ts` (cursor-replay SSE:
  snapshot, gap frames, journal polling)
- `web/src/features/chat/useNativeStream.ts` (reconnect
  with last cursor, dedup, gap flag)
- `test/native-stream.test.ts`, `web/src/pages/Chat.test.tsx`

Acceptance: reload replays by cursor without duplicate
text/turns; gaps are explicit; unknown refs 404, missing
run 400.

Tests: native-stream 2/2, Chat.test 1/1; full
./scripts/verify.sh exit 0.

Commit: 05.3 native stream commit (this chunk).

Next: 05.4 — Model/thinking/commands/skill controls.

### Task: 05.4 — Model/thinking/commands/skill controls

State: done

Files changed:

- `src/api/routes/native-resources.ts` (models, skills,
  commands, model selection, named operations)
- `web/src/features/chat/ModelSelector.tsx`
- `test/native-resources-api.test.ts`,
  `web/src/features/chat/model-selector.test.tsx`

Acceptance: only allowlisted local models are listed or
selectable (cloud choice 403); only loaded skills and safe
commands execute; steer/follow-up/compact operations
accepted; audit hook invoked.

Tests: native-resources-api 2/2, model-selector 1/1; full
./scripts/verify.sh exit 0.

Commit: 05.4 native resources commit (this chunk).

Next: 05.5 — Extensions/resources inventory parity.

### Task: 05.5 — Extensions/resources inventory parity

State: done

Files changed:

- `worker/src/resource-service.ts` (read-only discovery,
  SHA-256 fingerprints, unknown-executable fail-closed)
- `src/api/routes/native-resources.ts` (inventory route)
- `web/src/api/native-types.ts`, ResourceBrowser (fingerprint
  - status rendering)
- `worker/test/resource-service.test.ts`, `test/resources.test.ts`

Acceptance: all synthetic discovered rows fingerprinted;
executable/shebang extensions classified unknown; no auth
files read; no installs or startup attempted.

Tests: resource-service 1/1, resources 1/1; verify:runner
45 passed; full ./scripts/verify.sh exit 0.

Commit: 05.5 resources inventory commit (this chunk).

Next: 05.6 — Shared Pi memory access.

### Task: 05.6 — Shared Pi memory access

State: done (synthetic layer; live parity blocked)

Files changed:

- `worker/src/memory-service.ts` (shared-file JSONL
  MemoryService: list/search/recall/append-only update,
  no parallel Argus DB)
- `src/api/routes/native-memory.ts` (provider-backed
  list/search/recall + audited update)
- `web/src/features/workspace/MemoryPanel.tsx`
- `worker/test/memory-service.test.ts`,
  `test/native-memory.test.ts`

Acceptance: same fixture file read/written across service
instances (restart-safe revisions); routes enforce
provider delegation; no raw store/credential export.

Blocked: the real memory store engine is still unproven
(00.2/04.9). Host CLI / worker / browser parity on the
real store and the live owner test remain required in
09.3 before any parity claim.

Tests: memory-service 1/1, native-memory 1/1; full
./scripts/verify.sh exit 0.

Commit: 05.6 memory fixture commit (this chunk).

Next: 05.7 — Extension RPC dialogs and interactive status.

### Task: 05.7 — Extension RPC dialogs and interactive status

State: done

Files changed:

- `worker/src/dialogs.ts` (exact id+epoch correlation,
  authorization never conflated with confirmation,
  reconnect abort)
- `src/api/routes/native-dialogs.ts` (pending/answer/
  abort)
- `web/src/features/chat/ExtensionDialog.tsx` (safe text
  UI for select/confirm/input/notify/status/widget)
- `worker/test/dialogs.test.ts`, `test/native-dialogs.test.ts`

Acceptance: forged/stale answers rejected; authorization
dialogs route to the approval flow; reconnect aborts all
pending dialogs without replay.

Tests: dialogs 2/2, native-dialogs 1/1; full
./scripts/verify.sh exit 0.

Commit: 05.7 dialogs commit (this chunk).

Next: 05.8 — Browser/CLI handoff UI and synthetic round-trip.

### Task: 05.8 — Browser/CLI handoff UI and synthetic round-trip

State: done (synthetic; live CLI round-trip blocked)

Files changed:

- `web/src/features/workspace/ProfileOwnership.tsx`
- `src/sessions/profile-ownership.ts` (release now carries
  the nonce; FileFence creates its parent dir) — fixes a
  real gap: the interface could not release a real fence
- `test/profile-handoff-roundtrip.test.ts` (CLI -> browser
  -> CLI with shared-file memory)

Acceptance: ownership alternates without optimistic
release; shared memory record visible from both sides
with advancing revisions; dispatch blocked while CLI owns.

Blocked: live CLI -> browser round-trip against the real
profile still requires 04.9/09.3 proof and owner approval.

Tests: handoff-roundtrip 1/1, ownership 6/6, fence 4/4;
full ./scripts/verify.sh exit 0.

Commit: 05.8 handoff UI commit (this chunk).

Next: 05.9 — Phase 5 closeout.

## Phase 5 complete

Cards: 05.1, 05.1a, 05.2, 05.3, 05.4, 05.5, 05.6, 05.7, 05.8 —
all done in small validated commits.

Delivered: native session mapping + opaque refs (05.1),
scoped artifact transport (05.1a), native-bound idempotent
chat dispatch with 503 offline/CLI-owned rejection (05.2),
cursor-replay streaming with gap frames (05.3), allowlisted
model/thinking/commands/skills (05.4), fingerprinted
resource inventory (05.5), shared-file memory fixture with
audited updates (05.6), correlated extension dialogs with
authorization kept separate (05.7), and handoff UI with a
synthetic CLI -> browser -> CLI round-trip (05.8).

Open blockers carried forward:

- Real memory store engine/format still unproven; live
  CLI/worker/browser parity and the owner test are
  required in 09.3 before any parity claim.
- Live CLI -> browser round-trip against the real
  profile requires 04.9/09.3 proof and owner approval.
- Browser desktop/mobile screenshots remain blocked by
  the Firefox sandbox in this environment (HTTP 200 +
  jsdom only so far).
- Host Pi 1.11.0 vs container pin 1.10.0 drift.

Final gate at close: ./scripts/verify.sh exit 0 — backend
301 passed / 6 skipped, web 44 passed, runner 48 passed.

Next: Phase 6 — Full UX parity (06.1 onward).
