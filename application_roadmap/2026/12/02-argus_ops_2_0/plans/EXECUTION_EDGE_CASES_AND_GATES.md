# Execution edge cases and qualification gates

**Status:** planned refinement. [Gap review](PLAN_GAP_REVIEW_2026_12_25.md) ·
[Architecture](ARCHITECTURE_AND_PROTOCOL.md) · [Shared profile](SHARED_PI_PROFILE_AND_HANDOFF.md) ·
[Backlog](../backlog/ARGUS_OPS_2_0_BACKLOG.md). Read only the section referenced by the current task.

## X1. Safe baseline and repeatable Compose workflow (00.0, 00.1, 08.4, 08.6)

Current `compose.yaml` defines `.env` as `env_file` in test and dev, and dev mounts the actual host
workspace. Do not run the old gate blindly during implementation. The first card changes test/dev
services before running anything that could load real credentials. Read files statically first; audit
`compose.yaml`, `Dockerfile`, `.dockerignore`, `.gitignore`, `package.json`, `vitest.config.ts` and
`test/integration/pi-live.test.ts`. Do not print or inspect `.env` values. Do not start `argus` as a
dependency of the test project. Use `--no-deps`, a separate Compose project and explicit committed
synthetic env file for test/dev (including opt-in live integration flags disabled by default). Remove
real `.env` service injection from test/dev; remove production workspace bind from dev by default,
and make any synthetic workspace a fixture mount. Compose interpolation itself reads `.env` by default:
use `--env-file` for test/dev and verify the rendered public fixture configuration. Inspect config
keys only or use assertions, never print rendered production secrets.

Task 00.0 creates `docker/test.env` (fake values only) and a repo-owned `scripts/verify.sh` using only
already-available shell, Git and Docker. The wrapper is mandatory for test runs: stage approved tracked
and intended untracked source (including pending tests; reject ignored secret/data paths and untrusted
symlinks) in a temporary directory outside the repo, pass verified absolute staging path using a required
`ARGUS_TEST_SOURCE_DIR`, set explicit synthetic env, and invoke Compose. Test service source bind is
required staging directory, never defaults to the live source tree. Preserve exit code, clean temporary
staging on exit, and optionally accept exact argv after `--` for focused test/format commands, no `eval`.
Use a dedicated `compose.test.yaml` with only synthetic services. Run from the staged directory.
The wrapper sets `COMPOSE_FILE` itself to the absolute staged manifest after clearing inherited
Compose overrides. Pass only required Docker client settings and explicit synthetic inputs.
Do not inherit application variables, integration flags or a caller-supplied staging path.
Use the same staged tree as build context and source bind. Use a test-only image identity tied to
reviewed build inputs, independent of production and old dev tags. Production must render without
test variables. See Docker's [interpolation precedence](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)
and [Compose file selection](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/).

Test with fake secrets, ignored files, intended untracked source, a stray override file and conflicting
shell values. Assert the staged configuration before starting containers and inspect the built image
without the source bind as well as the running fixture. Document formatting workflow that
writes only intended workspace files back, so format does not silently modify only a discardable staging
copy. Target commands:

```sh
./scripts/verify.sh
./scripts/verify.sh -- npm run test -- test/pi-client.test.ts
# Inside the wrapper, in sanitized staging with ARGUS_TEST_SOURCE_DIR set by the wrapper:
export COMPOSE_FILE="$ARGUS_TEST_SOURCE_DIR/compose.test.yaml"
docker compose --env-file docker/test.env -p argus-ops-test --profile test run --rm --no-deps test npm run verify
```

Use a separate sanitized checkout or projection for dev watch, with synthetic fixtures and its own
Compose project. Keep the wrapper commands in AGENTS and docs. Initial validation of 00.0 can use the
new command before committing. Assert environment, mounts and networks contain no actual `.env`, production
volumes, host workspace/profile, socket or secret values. `--build` on service/image/lock changes,
with pinned reviewed image and build dependency lifecycle allowlist; separate named volumes and no
`--renew-anon-volumes` on production. Inspect `.dockerignore` build context with synthetic sentinel
files for `.db`, `.db-wal`, `.db-shm`, `.sqlite*`, keys, profiles, quarantine, personal artifacts and
config; extend ignores narrowly. No production Docker cleanup or pruning. No actual host dependency
installation. Ordinary test runner needs no internet model/infrastructure. Quarantine and package
acquisition only in explicit disposable environments. Phase 8 verifies clean checkout + Compose
build on supported Apple Silicon Linux ARM64 target, correct package/lock layer behavior, synthetic
startup/readiness/backup and teardown; amd64 only if claimed and verified. Docker and VPN are existing
prerequisites; no hidden host Node/npm, database CLI, certificate utility install or background host service.

## X2. Pi compatibility spike and resource startup (00.2, 00.2a, 04.1, 05.5)

Read actual host-installed Pi version via owner-approved read-only metadata (no Pi profile startup
while discovering). Current docs say Pi can automatically migrate old session formats on load, uses
`--session-dir` / `PI_CODING_AGENT_SESSION_DIR` / `sessionDir` for storage, and tries to install missing
configured packages during startup or reload. `PI_OFFLINE` blocks automatic Pi network/catalog checks
where supported, not every package/dependency/provider call. Verify against the **pinned version**
compatible with existing CLI; record exact command help/protocol capability and no real writes. Sources:
[session format](https://docs.earendil.com/pi/latest/session-format),
[sessions](https://docs.earendil.com/pi/latest/sessions), [packages](https://docs.earendil.com/pi/latest/packages),
[environment](https://docs.earendil.com/pi/latest/environment-variables).

Inventory effective global and project settings/config precedence, profile dir and session-dir overrides,
`SYSTEM.md`/append/context files, `AGENTS.md`, user/project `.agents/skills`, `.pi/skills`, package roots,
custom prompts/commands, package lock/git commit/integrity, existing extensions/dependencies/relative
paths/realpath, trust data and actual memory backend. Inventory content metadata and approved paths
privately; commit only safe counts/compatibility classification. Existing Pi trust state is not blindly
trusted as current code fingerprint: independently classify executable resources and project roots.
Use explicit startup trust/resource controls for the worker version and reviewed local resources;
no default trust of arbitrary projects. The selected runtime must not execute configured but unaudited
packages or auto-install anything during live startup/reload. Prebuild approved Linux deps in reviewed
images/worker caches using frozen lock and known source pins, no host cache writes. Reject missing or
drifted resource as explicit degraded/unavailable, with remediation, rather than Pi's silent skip.
Test Pi's startup flags, bundled tools, package resolver/override (`PI_PACKAGE_DIR` where supported),
project settings, session dir override and context files against synthetic manifest. Never run raw
`/reload`, `/install`, `/update`, `/share`, `/bug` upload or provider discovery as uncontrolled actions.

**Early go/no-go spike (before UI port):** use a disposable worker test image with pinned candidate Pi,
synthetic profile JSONL/memory fixture and the already-installed CLI with explicit throwaway
`--agent-dir` and session storage override (verify actual flags first). Demonstrate reads and clean
sequential writes across actual host/VM file sharing: session ID, cwd, context, branch, configuration,
correct memory store mechanism and one harmless configured hook. Use approved fake local provider or
native read-only session API if model is unavailable; record what is truly proven. Compare schema/version,
permissions, paths and extension fixture compatibility. Never load the actual private profile to test.
If correct memory-store format cannot be determined or compatible Linux Pi/resources cannot be built
safely, record exact blocker and resolve before investing in dependent UI adaptation or qualify a
supported single authoritative memory service. Phase 4 expands this minimal spike into full synthetic
handoff/approval/egress verification, and phase 9 proves real-profile continuity. This is a viability
gate, not a production profile migration or a claim that all resources already work.

## X3. Private topology and credential boundaries (03.2a, 03.3, 03.5, 04.4)

Use [ADR-0026](../../../../../docs/decisions/ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md).
Implementation target: `argus`, `pi-relay`, `pi-worker`, and `pi-egress` Compose services. The ingress
uses the existing owner-managed private HTTPS ingress for remote access. Local acceptance uses the
app's authenticated loopback listener; do not configure or test the owner's VPN. No new host service.
Only the authorized app entry point is published; the worker, relay and gateway have no host port.
Use separate networks `control` (web ingress only), `bridge` (Argus plus relay, internal), `execution`
(relay plus worker, internal), `worker-egress` (worker plus restricted gateway, internal); only the
reviewed gateway joins a network that can reach approved service destinations. Relay owns bridge and
execution **client** certs in its own service secrets, no profile mount, no shell/callback/generic proxy.
Worker receives execution endpoint server cert/key and public client trust material only. Use distinct
CA/certificate roles/EKU and fingerprint pinning. Never mount relay private client identity in worker
or include it in a worker image/env/log/argv. Worker has private authenticated listener, e.g. container
port 8092 only on `execution`; no host publish. Relay dials it, sends only leased typed commands, receives
ordered correlated response/event stream, no inbound worker callback; verify worker listener rejects
its own server identity, unknown certificate and local unauthenticated calls even from same worker.
The controller bridge 8091 authenticates relay only. Worker compromise cannot present relay/browser
credentials or directly reach controller bridge/API; it can still alter its scoped Pi data and falsify
its own observations. State that explicitly. The worker's server identity and its tool gate belong to
execution-domain trust; tests must prove normal/untrusted tool actions cannot bypass authenticated
operation paths. No claims of OS separation between arbitrary same-user extension code and worker.

Use allowlisted inference endpoints (existing Ollama/OpenAI-compatible service), exact HTTP methods and
paths for model listing/show/chat/completions/generate/embeddings only as needed by pinned Pi, validate
model ID/request size and approved modalities. No arbitrary upstream URL, proxy `CONNECT`, redirects,
user-provided headers or host override, model pull/create/delete, registry, unreviewed fallback model,
external model discovery, arbitrary auxiliary model calls. Gateway uses explicit endpoint identity,
resolved IP/port allowlist, pinned certificate where applicable, no redirect/DNS rebinding or alternate
proxy escape. Separate approved retrieval/infrastructure operations (specific HTTP/TCP/SSH targets),
with explicit read/write authorization and scoped worker/tool credentials only. Auth on sensitive
services stays local, never streamed to Argus. Existing host service on loopback must be reached only
through already-authorized interfaces; if unreachable, no silent host Ollama/service rebind. Test
worker attempting control-plane address, relay identity, DNS/internet, host gateway direct, alternative
IP/proxy/IPv6, cloud provider and gateway target escape. Docker `internal` networks are a starting
mechanism, not proof of actual Desktop network restrictions. Record packet/request observations from
synthetic test services. No public egress path to profile or model content.

## X4. Browser auth, read guards and safe manual actions (02.1–02.5, 06.1–06.6)

Implement local owner bootstrap via a documented Compose administrative command (read password from
private stdin/secret file, never command-line args, shell history, log, browser localStorage, or
committed `.env`). Store salted memory-hard password hash (reviewed Node crypto scrypt parameters),
constant-time comparison behind bounded login rate limits with non-enumerating error responses.
Generate strong random session IDs; store only digest, session identity/issued/idle/absolute expiry,
revoke, rotate after login/password change/reauth. Secure HttpOnly SameSite=Strict cookie in production,
prefer `__Host-` with Path `/` and no Domain, CSRF token bound to authenticated session, in-memory UI
storage only. Reject missing/invalid Origin/CSRF on state-changing routes including login/logout
(use a pre-auth CSRF challenge or approved same-origin login contract) and exact expected Host on all
requests. No loopback exemption in 2.0. Credentials/configured owner are independent of VPN identity.
Define `ARGUS_MODE=legacy|v2-test|v2` or equivalent validated configuration; v2 requires auth, HTTPS
origin, private proxy and worker policy. Legacy mode remains only during migration and does not share
2.0 profile, routes or fallback auth. No unauthenticated write or bearer-token fallback in v2. Never
accept arbitrary forwarded Host/Proto/IP headers; if reverse proxy used, exact trusted connection and
header normalization, upstream port loopback only; don't expose plaintext on a VPN or LAN interface.
Use exact allowed source/identity VPN policy plus independent application auth. Session invalidation
terminates attached SSE/terminal leases and cancels pending approvals, prevents newly dispatched
operations for that session. Apply X5 cancellation to its active work. Test actual disconnection
behavior rather than assuming cookie revocation closes old streams.

Profile release means no shared mutable state reads even for browse/discovery. Serve only existing
redacted Argus history/analytics and clearly labeled cached safe resource metadata; no raw native
history/memory/file access or terminal during CLI/uncertain/released. New requests to those endpoints
return `409 profile_unavailable` (or `503 runner_unavailable` when connection absent), never silently
queue for later execution. Acquire/release routes return pending operation IDs, show actual state and
final close acknowledgement, do not grant immediate access by optimistic state.

Manual terminal and filesystem/Git: terminal has recent reauth, explicit bounded lease and project
root, user-only input, no model-callable API path. On terminal close/revocation/profile release,
terminate process tree; manual commands aren't model-generated approvals. Scope mount permissions
outside terminal (no `.env`/auth/key/raw identity files), sanitize terminal escape/OSC hyperlinks and
clipboard, no arbitrary HTML/URL loading. Browser file handle is scoped to worker/profile/project
and generation, validated canonical mount/root and immutable handle/digest where action approval is
required, rejects traversal, symlinks escaping allowed roots, protected credentials and TOCTOU swap.
Do not expose raw filesystem by path. For Git, inspect hooks, filters, credential helpers and project
config, prefer reviewed read-only structured git commands with external diff/textconv disabled; any
checkout/commit/worktree/push needs explicit scoped action and reviewed environment (never push as
implementation agent without permission). Unknown repository config requiring executable behavior
must be reviewed. UI displays sanitized previews with no active HTML/SVG/remote images, iframe
sandbox without same-origin privilege, no API credential inherited, no active service-worker caching
of sensitive content. Preserve explicitly authorized artifact viewing in protected UI.

## X5. Command, turn and event lifecycle (03.4, 03.5, 04.6a, 04.7, 05.2, 05.3, 07.2)

Use stable identifiers with distinct purposes:

- `clientRequestId` scopes to operator + native/legacy conversation and canonical request digest;
  same key/same digest returns original task, same key/different digest `409`, unique DB constraint.
- Allocate `runId` for turns and `dispatchId` for each dispatch before delivery. Each `commandId`
  is unique in the permanent dispatch ledger and never reassigned. Connection/ownership `epochId` is a
  lease fence, not an event identity. A command is potentially executed as soon as it is handed out,
  even if no ack returns. Record handing out and intent before delivering. Journal worker claim with
  digest before execution, accept at most once, cancel/expire before effect if possible; uncertain
  after delivery is `interrupted`, never re-dispatch by retry. Safe retransmission only of a proven
  known-unexecuted command in same live epoch using worker idempotency, otherwise explicit new task.
- Use the stable worker, scope kind, scope ID and sequence from [protocol D](ARCHITECTURE_AND_PROTOCOL.md#d-bridge-envelope-and-operation-allowlist)
  across reconnects. The scope ID is the run ID for turns and the command ID for standalone controls.
  Persist stable originating epoch, digest, cursor atomically with DB updates. New authenticated
  epoch may retransmit previously committed/uncommitted events for the same original scope only during
  explicit reconciliation; never accept a stream from unrecognized old epoch as active command.
  Duplicate equal digest acknowledged without changing state, conflicting duplicate/gap blocks
  projection and requests missing range; unrecoverable gap marks execution interrupted/incomplete with
  audit; do not synthesize missing final response or stats. Queue size/retention must be bounded;
  keep receipts for retained run history or tombstone to prevent old IDs from being accepted after
  pruning. Late events may append labeled audit evidence, do not revive terminal task or recalculate
  terminal aggregates from uncertain effects. Ack only after commit. Worker spool stores bounded
  sanitized events and control receipts. Exclude private read bodies and terminal bytes.
  Delete spooled events after verified acknowledgement.

**Loss of authority (03.5, 04.5–04.7, 06.3).** The controller owns renewals. Relay forwards
them only for the current authorized epoch. Relay connectivity alone cannot renew a worker lease.
Enforce a local monotonic deadline at the worker, bounded by the controller grant and at most three
heartbeat intervals from the last fresh renewal. Reject delayed, duplicate or old renewals that
would extend expired authority. Bind terminal and approval grants to their originating session.
On explicit revocation or detected loss of either authenticated hop, stop accepting effects, expire
pending decisions, close PTYs and abort active work as below. A silent partition must trigger the
same behavior by the deadline. Keep ownership uncertain until confirmed close and reconciliation.
Browser SSE reconnect alone does not imply loss of worker authority.

Serialize approval consumption against revocation in the controller transaction. The existing
one-use consumption authorizes execution at the point of use without a second owner prompt. If revocation
wins or the worker receives no grant, deny. If grant delivery might have preceded revocation, treat the action
as potentially executed, attempt cancellation and reconcile. Never promise a disconnected worker
can observe revocation instantly. Reject expired grants even if the command itself remains valid.

Pi latest documented RPC `prompt` may return `started`, `queued`, or `handled`. An extension command
can execute immediately and independently even during streaming. `steer` and Pi `follow_up` queued
messages are not ordinary independent tasks, and `abort` alone may continue queued work. `clear_queue`
before abort is the documented behavior for cancelling pending Pi messages. Verify supported commands
and semantics for exact worker version; source [Pi RPC commands](https://docs.earendil.com/pi/latest/rpc-commands).

- Standard user prompt is accepted once as canonical task; if unexpected `queued` occurs on a supposedly
  idle Pi process, treat as protocol/state error, clear/abort and reconcile, not success. `handled`
  is an explicitly typed command outcome, not ordinary LLM completion. For reviewed commands, capture
  immediate result/audit and any independently started agent work via correlated event lifecycle; if
  correlation unsupported, disable that command until a reviewed adapter exists. Preserve ordinary
  skill/prompt-template expansion. Never forward unknown slash command, direct `!`/`!!` shell shortcut,
  `/share`, `/bug` upload, `/login` cloud route, update/install, or raw Pi RPC from browser.
- **Steer:** route to active authorized task + run as audited attributed user message/control action,
  bound to exact active epoch; update the active transcript, no extra completed task or double usage.
  Persist queued/handled/actually consumed state, show canceled/discarded steering content explicitly.
  No model-independent hidden commands while run is active. Only allow vetted Pi steer semantics.
- **Follow-up:** initial 2.0 queues a separate durable Argus task and dispatches only after current
  settles/immutable completion; avoid letting Pi internal follow-up start untracked work. Preserve
  same native session identity. UX can show queued next turn, cancel or edit as new request. This
  preserves Pi Web-like follow-up while ensuring one task/run ledger per turn. If later native Pi
  internal follow-up is supported, introduce explicit correlated child run accounting and dedicated
  tests before enabling it. Compaction/summary/title is an explicitly attributed authorized local-only
  operation with its own recorded usage, whether attached to active run or independent control task.
- **Cancel/release/revoke:** prevent new dispatch, clear queued Pi steering/follow-up using pinned Pi
  supported call or terminate session if unsupported; send abort and await actual settled/closed
  with bounded deadline; clear local queued follow-ups belonging to released profile as canceled or
  keep only owner-selected not-yet-dispatched task with visible paused state. Default release pauses
  existing never-dispatched tasks, rejects new submissions, and requires owner explicit resume after
  reacquire. Never replay interrupted or possibly executed tasks. Restore unsent draft text to private
  UI only if safe; account for delivered vs discarded prompts. Kill/reconcile if Pi continues after
  abort or does not close. Treat direct terminal commands separately as manually authorized leases.
  Disable Pi automatic retry where potentially ambiguous or side-effecting, or prove retry safety
  and log what was retried; do not rely on default retry setting. Child processes not joined to
  supervisor tree must be terminated by container stop before profile ownership release.

Usage accounting: source provider actual values per stable assistant message/usage event; cumulative
`message_update` overwrites previous snapshot of that same message only; sum final usage for distinct
messages/explicit nested tool or compaction events once. Establish provider field semantics at phase 4
fixture so nested usage already included in parent isn't double-counted. Persist unknown fields as null,
not zero; show exact identity, source, local cost if available labeled estimate; keep duration from
recorded run boundaries. A tool name/start/end and sanitized result are evidence, final model text is
model output, no fabricated result. Keep legacy stored metrics unchanged. `get_session_stats` or
native file usage describes session-wide totals (may include CLI turns, forks, compaction); show in
separate `Pi session usage` views. Argus task/analytics aggregate only Argus runs once; no addition of
session total to those counters. Identify forks/branches scope, incomplete stats and missing values.

## X6. Data and interactive transport contracts (05.1a, 05.2, 05.3, 06.2, 06.3)

**Safe projections (02.3, 03.5, 05.2–05.3).** Existing 1.x event routes return stored payloads.
The 1.x manager redacts individual events but also extracts final text and errors separately.
Preserve historical rows and counters. In v2 expose only allowed fields through a shared safe
projection for legacy detail, audit, search, exports and replay. Exclude raw events, reasoning,
unknown fields and protected values. Do not depend on a collapsed UI to hide them.

Drop reasoning and unsupported fields before worker spooling. Buffer incomplete sensitive text
across deltas within a fixed bound, withholding ambiguous tails on truncation, disconnect or error.
Use the same sanitization rules before controller writes for prompts, results, errors, tool output
and messages, including the final text path. Publish only sanitized committed deltas for replay.
Test a fake secret split across frames, a reasoning event, a final result and a historical raw
payload. Inspect reassembled live and replay output, worker spool, new DB rows and exports. Verify
old rows unchanged. Pi's own session files remain outside this projection.

Existing `/v1/stream` is an overview snapshot SSE contract. Preserve it for existing dashboard and
clients or version explicitly; do not silently convert it to chat-event SSE. Use dedicated
`GET /v1/tasks/:id/stream?after=<committed-cursor>` with `id`, `event`, JSON `data` fields, sanitized
records, monotonic committed IDs, `Last-Event-ID` support, explicit gap/pruned error and canonical
`GET .../events` paging. Initial snapshot + cursor replay must be race-free; subscribe after durable
cursor or buffer and dedup live overlap. Bounded backpressure, heartbeat, reconnect capped delay,
logout/revoke/expiry closes connection. No bearer token in query URL. Separate authorized terminal
output stream scoped to lease/generation with bounded ephemeral sequence and no transcript duplicated
into Argus task ledger. Do not use `innerHTML` for tool output or terminal text.

Existing media store accepts raw attachment bytes and indexes metadata/ownership, but worker has no
Argus media volume. Introduce an authenticated route pair on controller bridge and execution-channel
relay path, e.g. `POST /bridge/v1/artifacts/init`, `PUT /bridge/v1/artifacts/:id/chunk`,
`POST /bridge/v1/artifacts/:id/complete`, guarded `GET` chunks. Names in implementation ADR may vary;
contract must be fixed before native attachment task. Transfers use opaque transfer ID, owning
operator/run/epoch/command, direction, filename sanitized, declared MIME and size capped, content
SHA-256, fixed chunk ranges/index, token validity/access scope, timeout/quota. Store staging bytes in
worker-private or control-plane media staging dir, not host profile or arbitrary project path. Verify
MIME, byte count and full digest before final atomic publish/dispatch; duplicate matching chunk
idempotent, conflicting chunk or unowned transfer rejected; abort/expiry/cleanup never deletes committed
artifact or Pi profile. No arbitrary URLs or paths, no base64 in database/events, no transfer token in
logs. Pi image payload only at final RPC boundary after approved local model modality test. For normal
file paths/metadata already on host, use worker scoped handle, not a raw cross-container path. If
browser-upload path must persist for CLI session rerun, explicitly place authorized browsable artifact
in stable owner-approved shared task artifact path, with recorded native working-directory anchor and
retention; do not reference container-only temp path as persistent owner context. If keeping bytes in
Argus only, persist a safe user-visible unavailable reference and make export/continuation semantics
clear, never silently lose attachment or expose credentials. Bidirectional media tests cover both
routes, repeated chunk, cancel, partial, expiry, hash mismatch, wrong owner/run, worker restart,
malicious MIME, session resume and native CLI path visibility.

## X7. Cutover, two backup domains and recovery (07.1, 08.4, 08.6, 10.1–10.5)

Make dependencies and environment versioned and reproducible. Test a scratch Compose project from
clean checkout with synthetic `.env`, pinned images, worker/relay/gateway, private ingress/auth and
readiness. Record `docker compose config` assertions without real values, source/lock/image digests,
worker Pi version, no host dependency installers, exact create/start/stop/revoke commands and health.
Use Compose/container-provided tooling to generate credentials, run migrations and backup/restore.
Never require host npm/sqlite/openssl or an extra host service. Production Compose default cannot
secretly start Discord or legacy/public auth once v2 is chosen. Pilot 2.0 uses no Discord token or
network path. No automatic gateway re-enable in rollback.

**Pilot history (08.4, 09.1, 10.1, 10.4).** Use one writable Argus history across the pilot and
release. Before the first real pilot turn, obtain approval for a maintenance window including the
1.x pause. Drain and stop legacy writers, disable automatic restart, take the consistent Argus
backup below and restore it to private pilot volumes. Keep the old volumes stopped and unchanged.
Run additive migrations on the pilot copy. Retain that DB and media through release. Verify the
original history plus pilot tasks, audit, metrics and media exactly once. Never restore the old
snapshot over pilot work. If a pause is unavailable, block live attachment until a separate
reconciliation design passes a two-history rehearsal. On aborted pilot, preserve the pilot volumes
and reconcile new records before permitting an older writer. Discord retirement stays in phase 10.

Backup domains:

1. **Argus operational DB and media:** while writes quiesced use supported SQLite backup API/fully
   stopped consistent copy including media files, schema version, record counts by source and status,
   attachment SHA-256 equality, FTS/integrity/foreign keys. Save owner-only outside repo/image/build
   context. Restore to a separate disposable Compose project first, verify old schema/metrics and new
   migrations. Additive migrations preserve old data; old release binary may not tolerate newer schema,
   so rollback rehearsal uses compatible DB schema/backup plus explicit reconciliation of post-backup
   Argus records rather than silently dropping operational history. Stop all pending execution before
   changing versions, no replay of uncertain or already dispatched commands.
2. **Owner Pi profile:** consistent private backup of real profile/session/memory stores only after
   CLI and all worker/extension processes are closed and store-specific supported checkpoint complete.
   Include triggers/sidecars/auxiliary files required by extension and metadata/permissions; never
   omit WAL state or use arbitrary live file copying. Validate restore on disposable fixture or owner-
   authorized private backup test, keep sensitive data outside repo, build context and screenshots.
   Default rollback stops/revokes v2 worker, preserves the latest shared profile, and returns to CLI
   using confirmed-compatible Pi version. Do not restore an older Pi backup or downgrade session
   format automatically; if recovery genuinely requires it, compare/reconcile newer CLI/browser
   changes and obtain explicit approval for exact restore/data-loss scope. Do not allow two worker
   versions to access the same profile concurrently, nor silently start legacy container Pi on it.

Owner pilot and release gates: actual cross-platform session and memory round-trip recorded, all
resource entries classified and legitimate required functionality verified; no live profile before
synthetic compatibility, security and backup evidence. Recheck upstream source/lock/provenance and
review unresolved high/critical issues, network boundary, auth and key roles, worker mounts and owner
fence; pilot never exports real secrets/screenshots. Recovery doc covers emergency stop, release/CLI
handoff, certificate rotation, lost worker/DB integrity, uncertain owner, rollback, and safe update
sequence. Each check has result/actual evidence and remaining risk in progress note. An unavoidable
incompatibility can be resolved by approved equivalent preserving user requirement; core shared data,
Compose-only deployment, local inference, auth and Discord removal do not become optional.
