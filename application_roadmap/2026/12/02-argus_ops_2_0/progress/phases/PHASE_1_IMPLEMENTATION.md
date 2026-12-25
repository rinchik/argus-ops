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

### Task: 01.2 — Port shell/sidebar and routing

State: done

Files changed:

- `web/src/features/workspace/Sidebar.tsx` (presentational,
  mock WorkspacePort only)
- `web/src/components/Layout.tsx` (Sidebar + Tools/Files
  panel toggles; existing nav/theme behavior preserved)
- `web/src/styles/app.css` (sidebar/panel styles)
- `web/src/components/Layout.test.tsx` (5 tests)

Acceptance: session/project sidebar from mock data, selected
session navigates to /chat, Tools/Files panels toggle,
back navigation works, off-canvas toggle exposes
aria-expanded. Existing management routes unchanged.
No privileged or upstream server source copied; only
presentational layout concepts from the reviewed matrix.

Tests: Layout.test.tsx 5/5; full ./scripts/verify.sh exit 0
(backend 213 passed / 6 skipped, web 32 passed).

Security: mock-only data; no network, profile, or upstream
imports.

Deviation / remaining risk: desktop/mobile browser evidence
still blocked by the host Firefox sandbox (00.1 finding);
jsdom tests cover routes, selection, back, toggles, and
narrow-viewport toggle. Retake browser evidence at 01.5.

Commit: 01.2 shell/sidebar commit (this chunk).

Next: 01.3 — port composer and conversation list.

### Task: 01.3 — Port composer and conversation list

State: done

Files changed:

- `web/src/features/chat/Composer.tsx` (multiline draft,
  Send/Stop, Enter/Shift+Enter)
- `web/src/features/chat/MessageList.tsx` (role text, sanitized
  MarkdownView for assistant text, tool cards)
- `web/src/features/chat/MockChat.tsx` (mock-mode wiring to the
  01.1 ChatPort; failed send retains the draft)
- `web/src/features/chat/composer.test.tsx` (4 tests)
- `web/src/styles/app.css` (composer/message styles)

Acceptance: fake-streaming fixture drives send -> deltas ->
done; draft retained on failure; hostile markup sanitized;
tool cards render. Live `web/src/pages/Chat.tsx` (1.x API +
attachments) untouched and its tests still pass.

Tests: composer.test.tsx 4/4; full ./scripts/verify.sh exit 0
(backend 213 passed / 6 skipped, web 36 passed).

Security: presentational + mock only; MarkdownView sanitizes
assistant text; no network or upstream imports.

Deviation / remaining risk: browser evidence still blocked
by the host Firefox sandbox (00.1 finding); jsdom coverage
stands in until 01.5.

Commit: 01.3 composer commit (this chunk).

Next: 01.4 — port resource browser and settings.

### Task: 01.4 — Port resource browser and settings

State: done

Files changed:

- `web/src/features/resources/ResourceBrowser.tsx`
  (skills/extensions/prompts/models/tools, kind filter,
  unavailable reasons from the 01.1 mock port)
- `web/src/features/resources/extension-config.ts`
  (pure shape validation; unknown keys rejected)
- `web/src/features/resources/SettingsPanel.tsx`
  (local theme, mock model/language status, config
  validation preview; writes nothing)
- `web/src/features/resources/resources.test.tsx` (6 tests)

Acceptance: fake skills/extensions/packages/prompts,
theme/language/model status, extension config validation.
No filesystem or profile access; live Resources page
untouched.

Tests: resources.test.tsx 6/6; full ./scripts/verify.sh
pending in this chunk (see commit message).

Security: mock-only; validation is shape-only, no
file access or execution.

Commit: 01.4 resources commit (this chunk).

Next: 01.5 — Phase 1 integration and browser evidence.

### Task: 01.5 — Browser shell checkpoint

State: done with browser-evidence deviation

Evidence:

- Isolated-container HTTP probe (verify.sh, Discord disabled,
  web dist built): /, /chat, /analytics, /resources, /tasks,
  /executions, /audit, /conversations, /healthz all 200.
- Full ./scripts/verify.sh exit 0 (backend 213 passed /
  6 skipped, web 42 passed) - no route/metric regressions.
- Provenance re-reviewed: Phase 1 adopted no upstream files,
  no dependency changes; PROVENANCE.md and docs/dashboard.md
  updated with planned-vs-implemented state.

Deviation / remaining risk: desktop/mobile browser screenshots
could not be captured - Firefox headless fails in this sandbox
(00.1 finding: profile/sandbox xattr error, reproduced at
01.5). jsdom tests (F01 shell/sidebar, F04 composer/streaming,
F15 resources/settings) stand in; retake browser evidence
with approved tooling at Phase 2/3 checkpoint.

Commit: 01.5 checkpoint commit (this chunk).

Phase 1 complete. Next phase: 02 (bridge contract) per
PHASE_02_TASKS.md - read START_HERE.md first.
