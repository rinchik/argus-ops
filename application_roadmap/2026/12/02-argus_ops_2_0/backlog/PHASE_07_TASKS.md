# Phase 7 — Durable Argus history and operational features

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_7_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture E,G, [X5/X7](../plans/EXECUTION_EDGE_CASES_AND_GATES.md), F16–17, V21–24/V34/V36. Existing task pipeline remained in use through previous phases;
this phase finalizes storage and reporting parity and removes duplicate accounting hazards.

- [ ] **07.1 — Legacy migration preservation.** `src/db/migrations.ts`, `src/db/store.ts`,
      `test/db.test.ts`: create deterministic v1/v2 fixtures with Discord/web tasks, statuses, events,
      messages, approvals, token totals and media metadata; compare upgrade rows and source/status/time/
      model/usage/attachment hashes. Test fresh DB and all new migrations from older schema; emulate
      failure transaction and backup restore. **Pass:** V23 exact legacy logical invariants, no destructive
      rewrite, no history loss, migrations idempotent and `foreign_key_check` passes.
- [ ] **07.2 — Event projection and analytics correctness.** `src/pi/events.ts`, `src/tasks/manager.ts`,
      `src/db/store.ts`, `src/metrics/registry.ts`: map native events idempotently by stable worker/run/sequence independent of connection epoch;
      render output vs actual tool results, per-turn token/cache usage, duration, model, error and approval;
      deduplicate cumulative usage by individual message ID and nested/auxiliary usage according to provider contract; never sum full session totals into Argus stats. Test `test/metrics.test.ts`,
      `test/pi-events.test.ts`, `test/task-manager.test.ts`, new `test/native-analytics.test.ts`.
      **Pass:** V21/22/V34 one real effect/one metric across retry/reconnect, existing aggregates unchanged,
      native measures accurate, absent data labeled unknown.
- [ ] **07.3 — Dashboard and audit integration.** `src/api/server.ts`, existing overview/executions/
      analytics/audit routes, `web/src/pages/{Overview,Tasks,Executions,ExecutionDetail,Audit,Analytics,Resources}.tsx`:
      integrate runner status, model usage, native/legacy source attribution, pending approvals, tool
      timeline and errors, and original task/aggregate views. Add tests `test/dashboard-api.test.ts` and
      web Overview/Analytics/Audit fixtures. **Pass:** F16 preserved old stats/history and native search/
      drilldown, approvals/denials visible with exact safe audit, no fabricated reasoning or raw secrets.
- [ ] **07.4 — Native history projection/read access.** `src/api/routes/native-sessions.ts`,
      `web/src/features/chat/`, native resource service: browse actual fixture pre-existing Pi sessions
      and usage metadata on demand with stable native IDs, distinguish CLI-only native session totals from
      Argus-dispatched turns, branch/fork scope and unknown usage. Never add full session totals to Argus aggregates. Do not duplicate native memories/session files into SQLite. Test linking
      existing task to same native turn and historical native list. **Pass:** F02/F08/F16, V22/24 no
      double-count/migration of private data, search and authorized history display after restart works.
- [ ] **07.5 — Infrastructure operations workflow.** `docs/runbook.md`, task/approval and resource
      views, native approved diagnostics adapters: use existing user Pi tools and runbooks for HTTP/log/
      SSH-style read-only diagnostic fixture. Provide clear health/tool evidence and maintenance approval
      UI with exact target/action. Add `test/infrastructure-ops.test.ts` using fake service/logs/runner;
      no production changes. **Pass:** F17 investigation answer cites actual tool result, fake maintenance
      denied causes zero effects, exact approval causes one audited fixture effect. Update operational
      runbook and metrics docs.
