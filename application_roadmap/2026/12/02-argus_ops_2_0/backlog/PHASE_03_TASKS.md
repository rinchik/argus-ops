# Phase 3 — Containerized Pi worker and typed bridge

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_3_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture A–B,D, [X3 and X5](../plans/EXECUTION_EDGE_CASES_AND_GATES.md), security S3 and V09–10/31/34. Use fake runtime and throwaway profile only.

- [x] **03.1 — Versioned protocol.** Create `shared/runner-protocol/` pure TS and Zod discriminated
      envelopes/operation/event schemas, limits, digest/cursor validation and fixtures. Add first subset
      register/discover/submit/abort/events with separate run and standalone response schemas per D.
      Do not enable unimplemented handlers. Extend `tsconfig`/build
      only as required; add `test/runner-protocol.test.ts`. **Pass:** malformed/oversized/unknown,
      expiry/epoch, duplicate semantics, Unicode payload cases; no fs/exec imports.
- [x] **03.2 — Worker package scaffold.** `worker/package.json`, `tsconfig.json`, `src/main.ts`,
      `src/config.ts`, `src/pi-process.ts`, `src/execution-server.ts` initial fake process, `test/` fixtures. Add `npm run verify:runner`
      to root verify, deterministic lock and reviewed dependencies only. Build pure TS on Compose; provide
      Compose-only worker test command and reviewed Linux Pi image target. Validate image executable/profile selection with
      fake paths and minimal env; no host profile needed. **Pass:** runner unit/build gates, V05–06 fake
      secret environment isolation, no listening port/startup effect.
- [x] **03.2a — Credential-isolated relay and network topology.** `relay/`, `egress/`, `compose.yaml`,
      `Dockerfile`, `shared/runner-protocol/`: scaffold `pi-relay` with no profile mount and `pi-worker`
      execution server, separate `bridge`, `execution`, and `worker-egress` internal networks; relay is
      sole bridge client with separate execution client credentials, worker has only execution server
      credentials/CA trust. No worker-side callback listener in relay, no host publish or generic proxy.
      Add `test/bridge-topology.test.ts` and service fixture, `verify:runner` covers relay build/tests.
      **Pass:** V31 synthetic topology and role tests: Pi subprocess cannot read relay or web identity,
      cannot reach controller bridge/API directly, worker's own cert/anonymous request rejected by
      execution endpoint, relay has no profile or Docker socket. Follow [ADR-0026](../../../../../docs/decisions/ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md) and X3.
- [x] **03.3 — Enrollment and private listener.** `src/bridge/`, `src/config/index.ts`, `src/app.ts`,
      `src/db/migrations.ts`, `src/db/store.ts`, `compose.yaml`: separate internal Compose 8091 listener with no host publication and
      relay-only mTLS, separate execution-channel client/server role pins, cert fingerprint, register/version/epoch, revoke and safe status. Generate synthetic
      test CA/certs in temporary files (never commit keys). Test `backend test/bridge-auth.test.ts`.
      **Pass:** V09/V31 bad/unknown/revoked/wrong-role/client-browser rejected; valid enrolled relay and assigned fake worker join, internal-network-only bridge, no raw
      Pi RPC/public route. Add transport/enrollment ADR and docs; real enrollment deferred.
- [x] **03.4 — Command delivery and event journal.** `src/bridge/commands.ts`, `events.ts`,
      `src/db/store.ts` next migrations, implement claim, expiry, ack/started, bounded poll, cursor, per-run
      stable run/event/command receipt/digest and deduplication across reconnect epochs (X5). Test `backend test/bridge-delivery.test.ts`. **Pass:** expired/
      duplicate changed body/epoch mismatch unavailable, exact event retry idempotent even after authorized re-registration, conflicting digest denied, no uncertain command
      replay. Test two standalone commands each returning sequence 1, a mismatched response and
      a duplicate after reconnect. Both correct results apply once without synthetic tasks or usage.
      Align existing task graph but do not spawn real Pi.
- [x] **03.5 — Relay connection and worker execution client.** `relay/src/bridge-client.ts`,
      `relay/src/execution-client.ts`, `worker/src/execution-server.ts`, dispatch handlers,
      durable worker command journal before effect, heartbeat, pinned role identities, exponential capped backoff, explicit stop
      and safe event spool. Apply X6 projection before spooling and test fragmented text with V05.
      Test X5 loss of authority with each hop cut separately, a silent timeout
      and a late renewal using fake time. **Pass:** V09/10/21/22/26
      bridge-scoped cases, no credential leaks, reconnection only replays stable events, not uncertain commands, worker responses tied to assigned run; V31 relay never proxies arbitrary worker calls.
- [x] **03.6 — End-to-end fake Pi bridge.** `src/pi/native-engine.ts`, `src/pi/engine.ts`, fake connector
      in `test/fixtures/`, integration test uses existing mock Pi behind fake relay/worker and `/v1/tasks`. Limit this pre-ownership test path to explicit synthetic mode; v2 production dispatch requires profile gate (04.8). Keep
      old 1.x engine available during migration. Show runner status in API/dashboard, offline clean error,
      task ack/events/final/cancel. **Pass:** no real native profile, one accepted run yields one task and
      one execution, disconnected runner cannot dispatch. Record worker smoke instructions and limitations.

- [x] **03.7 — Scoped shared profile mount fixture.** `compose.yaml`, `Dockerfile`, `.env.example`,
      `worker/src/config.ts`, new `test/worker-mount-policy.test.ts`: implement manifest validation,
      explicitly selected agent directory, verified matching absolute session/project paths, read-only
      profile/resources with protected credential masks and actual writable subdirectory fixture mounts,
      separate Linux dependencies/cache and no worker/bridge host ports. Include dedicated shared
      cooperative fence directory independent of profile, not accessible to relay; verify mount semantics. Fail if source absent, target
      wrong or permissions invalid; use Compose bind `create_host_path: false`. Test only synthetic data.
      **Pass:** V27 worker can write fixture sessions/memory, cannot change RO settings/resources, no
      control-plane profile mount or host executable/install, missing source does not create empty store.
      Follow [shared profile P2–P3](../plans/SHARED_PI_PROFILE_AND_HANDOFF.md). Actual owner manifest deferred.
