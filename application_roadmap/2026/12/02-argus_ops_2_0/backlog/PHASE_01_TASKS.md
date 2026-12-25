# Phase 1 — Independent frontend foundation

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_1_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture A, master plan §3, F01–F15. All data is synthetic; use fake API adapters only.

- [ ] **01.1 — Typed frontend port scaffold.** `web/src/features/chat/`, `web/src/features/workspace/`,
      `web/src/api/types.ts` and `client.ts`: define view models and an interface for mock native projects,
      sessions, messages, models, resources, tools and stream states. Leave existing routes functional.
      Add `web/src/features/chat/chat-contract.test.ts`. **Pass:** strict typecheck, fake client fixtures,
      old Chat/Overview tests pass. No upstream `/api/*`, host API, or server import. Record provenance of
      reviewed UI files adopted.
- [ ] **01.2 — Port shell/sidebar and routing.** Adopt reviewed presentational layout and styling
      pieces to `web/src/components/Layout.tsx`, `web/src/App.tsx`, `web/src/features/workspace/`, existing
      CSS. Include session/project sidebar, tool/file panel toggles, route navigation and coherent theme.
      Test `web src/components/Layout.test.tsx` (new) for routes, selected item, back/forward and narrow
      viewport. **Pass:** desktop/mobile mock Browser evidence F01; existing management route reachable
      and unchanged in function. No privileged source copied.
- [ ] **01.3 — Port composer and conversation list.** `web/src/pages/Chat.tsx` and small chat
      components for multiline drafts, send/stop controls, role text, copy, safe Markdown, tool cards,
      attachments/status in mock mode. Preserve `MarkdownView` sanitization. Use fake streaming fixture.
      Test `web src/pages/Chat.test.tsx` and new composer/message test. **Pass:** F04 basic interaction,
      existing attachment submissions preserved, draft retained on failure, no XSS/raw HTML render.
- [ ] **01.4 — Port session and settings UI controls.** `web/src/features/chat/session-*`,
      `web/src/features/workspace/` views for native session search/new/resume/fork, models/thinking,
      commands, resource/status panels, dialogs, settings and keyboard navigation with mock data.
      Add focused component tests per control. **Pass:** F02/03/05/06/07/09 controls render only typed
      mock data and show unavailable states. No fake claims of successful live actions.
- [ ] **01.5 — Browser shell checkpoint.** Run existing web tests/build and synthetic browser actions
      for F01/F04/F15 at desktop/mobile. Capture redacted images/evidence. Review port provenance and
      dependencies again (V08), fix errors and ensure every current dashboard route/metric still works.
      **Pass:** reviewed standalone Argus UI shape and functional mock interactions, no external resource
      loads or untrusted APIs, no regression in existing pages. Update `docs/dashboard.md` with planned
      versus implemented state.
