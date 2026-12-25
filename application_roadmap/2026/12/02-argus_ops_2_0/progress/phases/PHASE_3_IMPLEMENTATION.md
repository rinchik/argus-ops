# Phase 3 · Containerized Pi worker and typed bridge

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_03_TASKS.md) · [Progress index](README.md)

**Status:** complete. 03.1–03.7 + 03.2a done; next phase: 04.

## Task completion records

### Task: 03.1 — Versioned protocol

State: done

Files changed:

- `shared/runner-protocol/` (package.json, tsconfig.json,
  `src/limits.ts`, `src/envelope.ts`, `src/validation.ts`,
  `src/fixtures.ts`, `src/index.ts`)
- `test/runner-protocol.test.ts`

Acceptance: versioned discriminated request/response/event
schemas for register/discover/submit/abort/events; standalone
per-operation responses; size limits enforced before parsing;
unknown fields rejected; digest format and strictly
increasing cursors validated; Unicode round-trips. No fs/exec
imports (asserted by test). No handlers enabled.

Tests: runner-protocol.test.ts 7/7; full ./scripts/verify.sh
exit 0 (backend 247 passed / 6 skipped, web 43 passed).

Security: strict parsing; oversized payloads rejected on byte
length; no untrusted code executed.

Commit: 03.1 protocol commit (this chunk).

Next: 03.2 — Worker package scaffold.

### Task: 03.2 — Worker package scaffold

State: done

Files changed:

- `worker/` (package.json + lock, tsconfig, vitest config,
  `src/config.ts`, `src/pi-process.ts` (FakePiProcess),
  `src/execution-server.ts` (register only; others 501),
  `src/main.ts` (disabled by default), `test/worker.test.ts`)
- `shared/runner-protocol/` (dist-based package: main/types,
  standalone tsconfig, devDeps, lockfile)
- `Dockerfile` (worker-build + worker targets, pinned
  pi-coding-agent@1.10.0, non-root uid 10002)
- `package.json` (`verify:runner` added to `verify` chain)

Acceptance: worker unit/build gates pass; config uses fake
paths and never reads control-plane secrets (V05/V06);
register accepted, other ops 501; image builds and exits
disabled by default; enabled binds 127.0.0.1:8092 only.

Tests: worker tests 4/4; docker build --target worker exit 0;
full ./scripts/verify.sh exit 0 (backend 247 passed / 6
skipped, web 43 passed, runner 4 passed).

Security: no host profile mounts; fake Pi only; no unimplemented
handlers enabled.

Commit: 03.2 worker scaffold commit (this chunk).

Next: 03.2a — Credential-isolated relay and network topology.

### Task: 03.2a — Credential-isolated relay and network topology

State: done

Files changed:

- `relay/` (package + lock, config rejecting profile/server/
  browser secrets, no-listener bridge-client stub, disabled
  main, tests)
- `egress/` (package + lock, allowlist-only policy + tests)
- `compose.yaml` (pi-relay/pi-worker profile-gated services,
  bridge/execution/worker-egress internal networks, no ports
  or volumes)
- `Dockerfile` (relay-build/relay targets, non-root uid 10003)
- `test/bridge-topology.test.ts` (V31 invariants)
- `package.json` (verify:runner covers relay + egress),
  `eslint.config.js` (worker/relay/egress/shared override)

Acceptance: relay rejects forbidden identity/profile env;
worker holds no relay/bridge secrets; relay never listens;
egress allowlist only; compose config renders; relay image
builds and runs disabled by default. mTLS transport itself
is 03.3.

Tests: relay 4/4, egress 3/3, topology 5/5; docker build
--target relay exit 0; full ./scripts/verify.sh exit 0
(backend 252 passed / 6 skipped, web 43 passed, runner
11 passed).

Security: no profile/Docker-socket mounts; no host ports;
internal-only networks; disabled by default.

Commit: 03.2a relay topology commit (this chunk).

Next: 03.3 — Enrollment and private listener.

### Task: 03.3 — Enrollment and private listener

State: done

Files changed:

- `src/bridge/certs.ts` (pure-TS X.509 v3 self-signed identity
  generation + SHA-256 fingerprints)
- `src/bridge/listener.ts` (mTLS listener: fingerprint +
  bridge-client role + epoch enforcement, register/status)
- `src/db/migrations.ts` (v4 bridge_identities),
  `src/db/store.ts` (enroll/get/revoke/list)
- `src/config/index.ts` (ARGUS_BRIDGE_* fail-closed),
  `src/app.ts` (start/stop bridge when enabled)
- `test/bridge-auth.test.ts`, `test/config.test.ts`,
  `test/db.test.ts` (v4 expectations)

Acceptance: anonymous/unknown peers 401, execution-role 403,
enrolled bridge client accepted, stale epoch 409, revocation
invalidates. Listener binds only when enabled with TLS
material; Compose keeps 8091 unpublished (internal network).

Tests: bridge-auth.test.ts 4/4; full ./scripts/verify.sh
exit 0 (backend 258 passed / 6 skipped, web 43 passed,
runner 11 passed).

Security: synthetic test identities only, generated in temp
files; fingerprints + roles enforced server-side; no raw
keys committed.

Commit: 03.3 bridge enrollment commit (this chunk).

Next: 03.4 — first bridge operations (see PHASE_03_TASKS.md).

### Task: 03.4 — Command delivery and event journal

State: done

Files changed:

- `src/db/migrations.ts` (v5 bridge_commands + bridge_events),
  `src/db/store.ts` (claim/ack/complete/expire + event journal
  methods)
- `src/bridge/commands.ts`, `src/bridge/events.ts` (digest
  deduplication, expiry, idempotent append, cursor polling)
- `test/bridge-delivery.test.ts`, `test/db.test.ts` (v5)

Acceptance: duplicate identical commands are idempotent;
changed bodies conflict; expired commands are unavailable,
never replayed; completion is once-only by the claimant;
event retries with identical digest are idempotent, digest
conflicts denied; two runs each start at cursor 1.

Tests: bridge-delivery 5/5; full ./scripts/verify.sh exit 0
(backend 263 passed / 6 skipped, web 43, runner 11).

Security: no Pi spawned; no HTTP surface yet (03.5 wires the
relay/worker clients).

Commit: 03.4 delivery journal commit (this chunk).

Next: 03.5 — Relay connection and worker execution client.

### Task: 03.5 — Relay connection and worker execution client

State: done

Files changed:

- `worker/src/command-journal.ts` (JSONL write-ahead journal),
  `worker/src/execution-server.ts` (HTTPS + fingerprint
  allowlist, /commands dispatch, /events spool, /heartbeat)
- `relay/src/tls-client.ts` (pinned-CA mTLS), `bridge-client.ts`
  (register/status + capped exponential reconnect, explicit
  stop), `execution-client.ts`, `projection.ts` (X6: drops
  reasoning, buffers split deltas until commit)
- `worker/test/dispatch.test.ts`, `relay/test/execution-client.test.ts`

Acceptance: journal written before effect; pending commands
never silently re-executed; mTLS fingerprint allowlist
enforced; projected events only (no reasoning, no partial
tails); explicit stop withholds buffered tail.

Tests: verify:runner 16 passed (worker 6, relay 7, egress 3);
full ./scripts/verify.sh exit 0.

Security: fake Pi only; no real profile, no host ports, no
bridge/API access from the worker.

Commit: 03.5 transport commit (this chunk).

Next: 03.6 — Recovery, duplicate suppression, and restart
evidence.

### Task: 03.6 — End-to-end fake Pi bridge

State: done

Files changed:

- `src/pi/native-engine.ts` (synthetic-only PiEngine over
  bridge journals), `src/api/server.ts` (/v1/runner/status)
- `test/fixtures/fake-relay-worker.ts`,
  `test/native-engine.test.ts`, `src/db/store.ts`
  (hasPendingBridgeCommand), `docs/deployment.md` (worker
  smoke instructions + limitations)

Acceptance: non-synthetic construction throws; disconnected
runner rejects dispatch cleanly; one accepted prompt yields
one fake start and settlement; abort settles aborted; runner
status exposed. 1.x PiClient retained.

Tests: native-engine 5/5; full ./scripts/verify.sh exit 0.

Security: synthetic mode only; no real profile, no Pi spawn.

Commit: 03.6 native engine commit (this chunk).

Next: 03.7 — Scoped shared profile mount fixture.

### Task: 03.7 — Scoped shared profile mount fixture

State: done

Files changed:

- `worker/src/mount-policy.ts` (manifest validation),
  `worker/src/config.ts` + `main.ts` (manifest validation at
  startup)
- `docker/worker-fixture/manifest.json` (synthetic),
  `compose.worker-fixture.yaml` (long-syntax binds,
  create_host_path: false, RO profile, RW sessions/memory,
  tmpfs fence), `.env.example`, `docker/test.env`
- `test/worker-mount-policy.test.ts`

Acceptance: synthetic manifest validates; missing/relative
sources, path mismatches, writable profile, home/SSH/Docker
socket sources, and fence-inside-profile are all rejected.
Actual owner manifest deferred (outside Git).

Tests: worker-mount-policy 6/6; full ./scripts/verify.sh
exit 0.

Security: no real profile paths; no host ports; fence is
independent of the profile and not relay-accessible.

Commit: 03.7 mount fixture commit (this chunk).

Next: Phase 3 closure — update backlog phase checkbox and
phase record status; then Phase 4 per START_HERE.
