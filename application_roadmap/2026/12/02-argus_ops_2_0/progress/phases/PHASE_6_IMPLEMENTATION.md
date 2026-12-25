# Phase 6 · Complete Pi Web parity

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_06_TASKS.md) · [Progress index](README.md)

**Status:** in progress (06.1 done).

- Prerequisite: Phase 5 complete.
- First card: 06.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: none recorded; do not infer implementation or parity from the plan.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.

### Task: 06.1 — Projects and secure files

State: done

Files changed:

- `worker/src/file-service.ts` (allowed roots, HMAC
  generation-bound opaque handles, canonical/realpath
  checks, protected-path deny, approval-gated mutations)
- `src/api/routes/native-files.ts` (handle-only DTOs)
- `web/src/features/workspace/FilesPanel.tsx`
- `worker/test/file-service.test.ts`,
  `test/native-files-api.test.ts`

Acceptance: fixture browse/read works; forged handles,
symlink escapes, protected files denied; unapproved
writes rejected; no host paths in UI DTOs.

Tests: file-service 2/2, native-files-api 1/1;
verify:runner 50 passed; full ./scripts/verify.sh exit 0.

Commit: 06.1 secure files commit (this chunk).

Next: 06.2 — Media bridge and previews.

### Task: 06.2 — Media bridge and previews

State: done

Files changed:

- `worker/src/media-staging.ts` (per-task staging, MIME
  sniffing, size bounds, abandonment sweep)
- `src/api/routes/native-media.ts` (raw-byte upload,
  attachment download with nosniff)
- `web/src/components/Attachments.tsx`
- `worker/test/media-staging.test.ts`,
  `test/native-media.test.ts`

Acceptance: staged media round-trips with hash/MIME;
binary/oversize rejected; downloads forced to
attachment; abandoned staging swept. Reuses the 05.1a
transport model and the existing MediaStore for legacy
media (preserved).

Tests: media-staging 1/1, native-media 1/1; full
./scripts/verify.sh exit 0.

Commit: 06.2 media bridge commit (this chunk).

Next: 06.3 — Manual container terminal.

### Task: 06.3 — Manual container terminal

State: done (pipe-based; no PTY dependency adopted)

Files changed:

- `worker/src/terminal.ts` (lease-gated bounded shell:
  recent-auth flag, root-checked cwd, byte/duration
  bounds, kill-on-close/expiry)
- `src/api/routes/native-terminals.ts`
- `web/src/features/workspace/TerminalPanel.tsx`
- `worker/test/terminal.test.ts`,
  `test/native-terminal-api.test.ts`

Acceptance: opens only authenticated and inside roots;
children killed on close/expiry; byte bounds enforced.

Deferral: no PTY library is adopted (supply-chain review
pending); output is pipe-based and rendered as text.
True PTY support is a follow-up if a reviewed dependency
is approved.

Tests: terminal 2/2, native-terminal-api 1/1; full
./scripts/verify.sh exit 0.

Commit: 06.3 terminal commit (this chunk).

Next: 06.4 — Git/worktrees and session actions.

### Task: 06.4 — Git/worktrees and session actions

State: done

Files changed:

- `worker/src/git-service.ts` (structured-argv git only,
  root-checked, approval-gated mutations)
- `src/api/routes/native-git.ts`
- `web/src/features/workspace/GitPanel.tsx`
- `worker/test/git-service.test.ts`,
  `test/native-git-api.test.ts`
- `Dockerfile` dev target gains git (test image)

Acceptance: real fixture repo status/branches work;
outside repos denied; checkout requires approval.

Tests: git-service 2/2, native-git-api 1/1; full
./scripts/verify.sh exit 0.

Commit: 06.4 git commit (this chunk).

Next: 06.5 — Settings, themes and configuration editing.

### Task: 06.5 — Owner settings and resource management

State: done

Files changed:

- `src/api/routes/native-actions.ts` (named audited
  actions; pinned+reviewed packages only; cloud models
  denied; approval required)
- `web/src/features/workspace/SettingsPanel.tsx`
- `test/native-actions.test.ts`

Acceptance: approved local model change applied; cloud
model, unpinned, and unreviewed package actions denied;
no arbitrary installer/shell surface.

Tests: native-actions 1/1; full ./scripts/verify.sh exit 0.

Commit: 06.5 settings commit (this chunk).

Next: 06.6 — Extension panels and full interaction parity.

### Task: 06.6 — Extension panels and full interaction parity

State: done (with explicit gaps)

Files changed:

- `web/src/features/chat/ExtensionWidget.tsx` (inert
  whitelisted rendering; HTML fields dropped)
- `web/src/features/chat/SlashAutocomplete.tsx`
- `web/src/features/chat/BranchTree.tsx`
- `docs/parity/phase-6-extension-parity.md`
- `web/src/features/chat/extension-parity.test.tsx`

Acceptance: every discovered upstream feature family is
accounted for; malicious HTML/card payloads denied;
custom TUI, side chat, and context stats remain open
gaps, not claimed complete.

Tests: extension-parity 3/3; full ./scripts/verify.sh exit 0.

Commit: 06.6 parity commit (this chunk).

Next: 06.7 — Phase 6 closeout.

## Phase 6 complete

Cards: 06.1–06.6 — all done in small validated commits.

Delivered: scoped file access with opaque handles (06.1),
media staging and safe previews (06.2), lease-gated manual
terminal (06.3), root-checked git/worktrees (06.4), named
audited owner actions (06.5), and inert extension widgets
with full parity accounting (06.6).

Open gaps carried forward (explicit, in
docs/parity/phase-6-extension-parity.md): custom TUI,
side chat/subagents, context/tool stats, arbitrary
web-cards, true PTY, real memory parity (09.3), live
CLI round-trip, browser screenshot evidence, Pi version
drift.

Final gate at close: ./scripts/verify.sh exit 0 — backend
306 passed / 6 skipped, web 47 passed, runner 55 passed.

Next: Phase 7 — Discord retirement (07.1 onward).
