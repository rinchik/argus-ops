# Phase 5 — Live sessions, chat, resources and memory

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_5_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture C,E,F and F02–09. All sessions/memories use synthetic native fixture profile.

- [ ] **05.1 — Native session mapping and API.** `src/db/migrations.ts`, `src/db/store.ts`,
      `src/api/routes/native-sessions.ts`, `worker/src/session-registry.ts`: add stable mapping and
      opaque refs, list/read/create/resume/fork/rename with pagination and project scope. Add
      `test/native-sessions-api.test.ts`. **Pass:** F02/03, V15 fake session list/history/resume across
      restart, branch lineage preserved, busy session denied, unauthorized path/foreign refs inaccessible.
- [ ] **05.2 — Bind every chat turn to native session.** `src/ingest/service.ts`,
      `src/tasks/manager.ts`, `src/sessions/manager.ts`, `/v1/tasks` route: use task idempotency, native
      session id and optional model/thinking/attachments; native context from Pi, no duplicate 1.x history
      injection. Add tests `test/native-dispatch.test.ts`, `test/context.test.ts`, `test/task-manager.test.ts`.
      **Pass:** F04 one submit/continue one persisted task per request, repeat same key idempotent, existing
      1.x paths work during transition, native follow-up receives prior context once, offline 503/queued
      explicit with no lost intent.
- [ ] **05.3 — Streaming and session navigation.** `src/api/routes/stream.ts` or existing stream route,
      `src/pi/events.ts`, `web/src/features/chat/`, `web/src/api/client.ts`: committed event cursor,
      incremental assistant/tool progress, final message, cancel and reconnect. Replace mock adapter for
      chat with authenticated API; keep existing detail routes. Test `test/native-stream.test.ts`,
      `web src/pages/Chat.test.tsx`. **Pass:** F02/F04, V22 reload/replay/delta/final stable order and no
      duplicate text/turn, browser/mobile state and error handling.
- [ ] **05.4 — Model/thinking/commands/skill controls.** `src/api/routes/native-resources.ts`,
      `worker/src/resource-service.ts`, `web/src/features/chat/`: expose real fixture model list,
      thinking, compact, steer, follow-up, commands and skill execution via named allowed operations.
      Add native mock tests and `test/native-resources-api.test.ts`; web selector/completion tests.
      **Pass:** F05/F06 actual local selection, skills loaded on demand, remote cloud choice denied,
      auxiliary inference policy retained, control actions auditable.
- [ ] **05.5 — Extensions/resources inventory parity.** `worker/src/resource-service.ts`,
      `src/pi/resources.ts`, `web/src/pages/Resources.tsx`, resource/settings panels: discover global
      and project skill/template/extension/package/tool metadata with active/disabled/incompatible status,
      fingerprint, provenance/capability and safe redaction. Provide typed approved activate/reload
      pathway. Tests `test/resources.test.ts`, native resources tests and web resources view. **Pass:**
      F06/07, V16 all synthetic discovered rows accounted for, unknown changed executable fails
      classification, no auth files/credentials exposed, no package automatically installed.
- [ ] **05.6 — Shared Pi memory access.** `worker/src/resource-service.ts` or dedicated
      `memory-service.ts`, `src/api/routes/native-memory.ts`, `web/src/features/workspace/MemoryPanel.tsx`:
      enumerate installed memory tool API on selected profile, use verified native extension operations
      for list/search/recall and authorized updates. Build a synthetic persistence fixture with an
      existing record and an automatic memory update hook matching the extension behavior. If no browse API, implement named auditable read-task bridge to verified native
      memory tool. **Pass:** F08/V16 same fixture record via host CLI/worker and browser, normal shared update
      visible after restart, no empty parallel memory DB, no raw DB/credential export. Record live owner
      test required in 09.3. Never copy real store.
- [ ] **05.7 — Extension RPC dialogs and interactive status.** `worker/src/pi-process.ts`,
      shared protocol, `src/api/routes/native-dialogs.ts`, `web/src/features/chat/ExtensionDialog.tsx`:
      map checked Pi select/confirm/input/notify/status/widget APIs; exact request/response correlation,
      timeout/abort, safe data. Authorization dialog never conflated with tool confirmation. Test fake
      extension asks, cancel, forged answer, reconnect. **Pass:** F07/F09 target command flow works with
      native synthetic extension and safe UI, unsupported custom TUI flagged for 06.6 equivalent.

- [ ] **05.8 — Browser/CLI handoff UI and synthetic round-trip.** `web/src/features/workspace/ProfileOwnership.tsx`,
      `web/src/api/client.ts`, profile ownership endpoints, shared session/memory integration tests. Show
      current owner and pending release, block new browser execution/read of mutable state while CLI/uncertain,
      close terminal/turns and display next CLI or browser acquisition action. On acquire reload config,
      sessions and memory (no stale cache). Run CLI → browser → CLI → browser synthetic session+memory+setting
      scenario using the existing CLI and Compose fixtures. **Pass:** V28 and F02/F08, exact record IDs and
      new turns/memories visible in both interfaces, old context preserved, no new host dependencies.
