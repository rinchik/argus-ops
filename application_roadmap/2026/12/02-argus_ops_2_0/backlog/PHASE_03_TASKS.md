# Phase 3 — Native runner and typed bridge

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_3_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture A–B,D, security S3 and V09–10. Use fake runtime and throwaway profile only.

- [ ] **03.1 — Versioned protocol.** Create `shared/runner-protocol/` pure TS and Zod discriminated
      envelopes/operation/event schemas, limits, digest/cursor validation and fixtures. Add first subset
      register/discover/submit/abort/events; do not enable unimplemented handlers. Extend `tsconfig`/build
      only as required; add `test/runner-protocol.test.ts`. **Pass:** malformed/oversized/unknown,
      expiry/epoch, duplicate semantics, Unicode payload cases; no fs/exec imports.
- [ ] **03.2 — Native package scaffold.** `native/runner/package.json`, `tsconfig.json`, `src/main.ts`,
      `src/config.ts`, `src/pi-process.ts` initial fake process, `test/` fixtures. Add `npm run verify:runner`
      to root verify, deterministic lock and reviewed dependencies only. Build pure TS on Compose; provide
      local throwaway runner test command for macOS. Validate absolute executable/profile selection with
      fake paths and minimal env; no host profile needed. **Pass:** runner unit/build gates, V05–06 fake
      secret environment isolation, no listening port/startup effect.
- [ ] **03.3 — Enrollment and private listener.** `src/bridge/`, `src/config/index.ts`, `src/app.ts`,
      `src/db/migrations.ts`, `src/db/store.ts`, `compose.yaml`: separate loopback host 8091 listener with
      mTLS, authorized cert fingerprint, register/version/epoch, revoke and safe status. Generate synthetic
      test CA/certs in temporary files (never commit keys). Test `backend test/bridge-auth.test.ts`.
      **Pass:** V09 bad/unknown/revoked/client-browser rejected; valid enrolled fake runner joins, no raw
      Pi RPC/public route. Add transport/enrollment ADR and docs; real enrollment deferred.
- [ ] **03.4 — Command delivery and event journal.** `src/bridge/commands.ts`, `events.ts`,
      `src/db/store.ts` next migrations, implement claim, expiry, ack/started, bounded poll, cursor, per-run
      receipt/digest and deduplication. Test `backend test/bridge-delivery.test.ts`. **Pass:** expired/
      duplicate changed body/epoch mismatch unavailable, exact event retry idempotent, no uncertain command
      replay. Align existing task graph but do not spawn real Pi.
- [ ] **03.5 — Runner connection client.** `native/runner/src/bridge-client.ts`, dispatch handlers,
      local command journal, heartbeat, pinned server identity, exponential capped backoff, explicit stop
      and safe event spool. Tests with synthetic server disconnect/duplicate/expiry. **Pass:** V09/10/21/22
      bridge-scoped cases, no credential leaks, reconnection only replays events, not commands.
- [ ] **03.6 — End-to-end fake Pi bridge.** `src/pi/native-engine.ts`, `src/pi/engine.ts`, fake connector
      in `test/fixtures/`, integration test uses existing mock Pi fed by fake runner and `/v1/tasks`. Keep
      old 1.x engine available during migration. Show runner status in API/dashboard, offline clean error,
      task ack/events/final/cancel. **Pass:** no real native profile, one accepted run yields one task and
      one execution, disconnected runner cannot dispatch. Record native smoke instructions and limitations.
