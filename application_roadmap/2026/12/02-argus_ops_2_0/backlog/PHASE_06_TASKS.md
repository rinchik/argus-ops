# Phase 6 — Complete Pi Web parity

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_6_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture C,F, [X4/X6](../plans/EXECUTION_EDGE_CASES_AND_GATES.md), security S4/S5, feature rows F01–15/F20. Always review imported UI file batches
against intake procedure before copying. Implement each domain and test with synthetic fixtures first.

- [x] **06.1 — Projects and secure files.** `worker/src/file-service.ts`,
      `src/api/routes/native-files.ts`, `web/src/features/workspace/FilesPanel.tsx`: explicit allowed
      roots/cwd, opaque handles, canonical path/ownership, protected path deny and handle generation binding, safe bounded listing/read/preview, permission
      gated edit/move/delete. Add `test/native-files-api.test.ts` and native symlink/TOCTOU tests, web panel
      tests. **Pass:** F10/V17 valid fixture browse and file operations work, traversal/secret/foreign
      paths denied, writes approved and audited, no arbitrary host paths in UI DTOs.
- [x] **06.2 — Media bridge and previews.** `src/media/store.ts`, attachment routes,
      `worker/src/file-service.ts`, `web/src/components/Attachments.tsx` and preview UI. Add bounded
      transfer with hash/MIME/limits, per-task native staging, cleanup and safe display/download, image and
      vision support with fixture model. Use no raw HTML/SVG execution, sandbox supported previews.
      Test `test/attachments-api.test.ts`, `test/attachments-dispatch.test.ts`, `test/media.test.ts`,
      new native media test, exercise prior 05.1a transport and ensure CLI-resumable artifacts use stable authorized shared project path or explicit unavailable reference. **Pass:** F11/V17/18/V35 existing media preserved, native transfer/generation
      works, unsafe mime/oversize rejected, abandoned transfer cleanup.
- [ ] **06.3 — Manual container terminal.** `worker/src/terminal.ts`,
      `src/api/routes/native-terminals.ts`, `web/src/features/workspace/TerminalPanel.tsx`, reviewed PTY
      dependency with provenance. Define explicit manual lease (recent auth, cwd, bounded bytes/rate/
      duration, resize, input/close, terminal output safe render, child cleanup). Never model-callable.
      Test fake PTY and temporary Linux worker terminal, `test/native-terminal-api.test.ts`. **Pass:** F12/V19/20
      approved manual commands/resize/output/close work, revoked/malformed/forged input denied, no orphan
      child or secret in audit. Test V26 with a running child during silent loss of controller
      renewals per X5. Verify closure by the lease deadline. Container OS verified. Use only reviewed
      existing macOS service interfaces.
- [ ] **06.4 — Git/worktrees and session actions.** `worker/src/git-service.ts`,
      named native actions routes, `web/src/features/workspace/GitPanel.tsx`: status/diff/branch,
      checkout selection, worktree creation/removal, project cwd and safe rename/archive/delete/export.
      Use structured argv, approved roots, exact approval for mutations; inspect hooks, filters, helper/credentials and disable external diff/textconv where supported; no unreviewed executable Git config. Add a synthetic temp git repo
      and native-actions API tests. **Pass:** F03/F13 correct current branch/diff/worktrees, denied edits
      no effect, no automation push or destructive action, historical Argus rows untouched.
- [ ] **06.5 — Owner settings and resource management.** `worker/src/resource-service.ts`,
      `src/api/routes/native-actions.ts`, `web/src/features/workspace/SettingsPanel.tsx`: approved shared-profile
      model/setting changes, agent resource enable/disable/reload, reviewed/pinned package install/update
      and remove, profile settings metadata only except explicitly approved maintenance after releasing both
      worker and CLI. Run approved worker dependency builds inside Compose only and never overwrite
      host Darwin dependencies. For Pi profile configuration, use owner CLI operation or narrowly
      approved Compose maintenance service with write scope and rollback. Test synthetic
      approved change, unreviewed source denied, drift, no cloud provider. **Pass:** F14 controls produce
      native fixture state, no arbitrary installer/shell, no real auth export; source intake gate required
      before executable package management action. Existing resources retained.
- [ ] **06.6 — Extension panels and full interaction parity.** `web/src/features/chat/`,
      `web/src/features/workspace/`, `worker/src/pi-extension/`: compare candidate feature inventory
      to port. Cover safe custom widget/panel/web-card rendering, slash autocomplete, context visual, session references, branch trees,
      side chat/subagent visibility when supported, parent task/approval attribution and sequential execution
      unless shared storage concurrency proven safe, context/tool stats and private export,
      branching/edit/follow-up controls, settings, terminal-only extension equivalence via reviewed
      terminal/command. Sandbox dynamic extension content without Argus cookies/API/network. Split by
      feature if needed. **Pass:** F02/03/07/09/14/F20 all discovered upstream features accounted for, synthetic
      custom panel round trip and malicious HTML/card denied (V18). Explicit compatibility gaps remain open.
- [ ] **06.7 — Desktop/mobile usability, PWA and browser evidence.** `web/src/styles/`,
      `web/src/features/`, `web/public/` if applicable: responsive session and side panels, scrolling,
      focus, keyboard/help, status/error, draft handling, installable static shell if adopted, no
      sensitive service-worker caching or external push/analytics. Confirm no direct upstream network or
      frontend path bypass. Capture Browser F01–15/F20 on synthetic fixtures and update parity matrix.
      **Pass:** desktop/mobile workflows functional, test/production build passes, no unresolved V04/18/19
      UI issue. Any feature not proven remains unchecked before phase 9/live.
