# Architecture and protocol specification

**Status:** planned contract for implementation phases 2–7. [Master plan](ARGUS_OPS_2_0_MASTER_PLAN.md).
Names in this specification are deliberate implementation targets. Verify Pi API details against the
installed version and record a focused ADR if a documented mechanism is unavailable.

## A. Module ownership and build boundaries

| Location                                                | Responsibility                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/api/auth/` and `src/api/routes/`                   | Browser auth, browser session, request/origin/role guards, route validation. Use existing Fastify API error envelope.                                                                                                                                                            |
| `src/bridge/`                                           | Separate bridge listener, device certificate identity, runner registration, leased commands and event receipt. No shell spawn.                                                                                                                                                   |
| `src/pi/engine.ts`, `src/pi/native-engine.ts`           | Pi domain interface and adapter to bridge. Existing `PiClient` remains available only for 1.x/fake until cutover.                                                                                                                                                                |
| `src/sessions/`, `src/tasks/`, `src/ingest/`            | Native session references, canonical submission, queue, approval orchestration, transitions, cancellation, event projection.                                                                                                                                                     |
| `src/db/store.ts`, `src/db/migrations.ts`               | All persistent writes and transaction/migration ownership.                                                                                                                                                                                                                       |
| `shared/runner-protocol/`                               | Pure strict TS/Zod schemas, version constants, types, fixtures, with no fs, credentials, process or transport dependencies. Build for controller and runner from same source.                                                                                                    |
| `worker/`                                               | Separate small package and build target. `src/main.ts`, `config.ts`, `bridge-client.ts`, `pi-process.ts`, `session-registry.ts`, `resource-service.ts`, `policy.ts`, `terminal.ts`, `file-service.ts`, `egress-policy.ts`. Use reviewed adapters, Node built-ins where possible. |
| `worker/src/pi-extension/`                              | Argus-owned, independently audited permission and event adapter passed explicitly to Pi at spawn. No auto-install into user's profile.                                                                                                                                           |
| `web/src/features/chat/`, `web/src/features/workspace/` | Reviewed upstream component ports plus Argus feature controllers. Import only from reviewed local UI/runtime contracts.                                                                                                                                                          |
| `web/src/api/`, existing `web/src/pages/`               | Single app client uses same-origin API. Existing analytics, overview, audit, resources, tasks, and execution pages retain behavior.                                                                                                                                              |
| `third_party/pi-web/`                                   | Reviewed provenance manifest, MIT license/NOTICE, upstream commit reference, any retained reviewed source required by attribution; exclude quarantine.                                                                                                                           |

Keep the current React/Vite shell and Fastify boundary unless phase 0 proves a specific upstream UI
feature requires a recorded minimal dependency change. Next.js routes, upstream terminal/agent APIs,
credential/model installers, preview proxies and session writers are never adopted blindly. Components
are migrated by feature, resolving Next-specific imports and replacing them with Argus API/client
calls. One router, one authenticated origin, one task coordinator, one Argus database writer. Runtime
credentials belong to the worker or control-plane domain that needs them. All builds, tests and worker
execution run in Compose. Only the existing macOS CLI is used in controlled synthetic compatibility
and real-profile handoff tests; no host tooling installation. Do not expose production user data to upstream code or CI.

## B. Deployment and enrollment

- Frontend/control plane binds only host loopback (existing container listener `8090`) with a
  VPN-restricted HTTPS entry point. Use the owner's chosen VPN ingress or local reverse proxy after
  verifying identity/ACL and firewall policy. If using Tailscale, use private Serve (not Funnel).
  No public tunnel, no public DNS requirement, no host all-interface publish. Development remains
  loopback with synthetic data. Health is a minimal, non-sensitive status only.
- Separate bridge listener on control-plane container port `8091`; connect only over an internal
  Compose network shared with `pi-worker`. Do not publish it to any host interface or proxy it from
  browser ingress. mTLS verifies enrolled worker identity and pinned local CA; reject mismatched,
  expired or revoked certificates, version/protocol mismatch and unauthorized worker ID. Store
  credentials in separate Compose secrets or owner-only mounts; never pass the control-plane API
  identity to Pi children, extension or terminal environments.
- The worker is its own non-root, capability-dropped Compose service with no host-published listener.
  It initiates bounded long polls and event batches via Node HTTPS over the private network. Use
  a separately scoped egress gateway/proxy for the existing local inference service and explicitly
  authorized diagnostic APIs; no direct public Internet route. Build all Linux runtime dependencies
  in an approved pinned image. Worker identity, data spool, dependency cache and control-plane volumes
  remain separate; the worker cannot write Argus SQLite. Never mount the Docker socket.
- First-run configuration and enrollment are Compose commands or authenticated setup using approved
  files: specify host profile path and selected project/resource paths, approved local models, pinned
  Pi worker version, storage layout and worker certificate. Mount the same Pi session/memory paths
  used by the host CLI. Validate shared paths, platform compatibility and permissions before spawn.
  No automatic settings edits, package install or Ollama rebind. Keep state `released` until owner
  explicitly acquires browser ownership after closing CLI.
- Use only `docker compose` to run, stop, upgrade or remove the worker. No native Argus service or
  development dependency. A graceful release drains/aborts turns, closes every Pi/extension/terminal
  process and memory DB handle, records release, and disallows new spawn until explicit acquisition.
  Use an owner-facing handoff workflow documented in [Shared Pi profile and CLI handoff](SHARED_PI_PROFILE_AND_HANDOFF.md),
  with optional repo-only shell helper using existing Compose and Pi. Host CLI cannot be reliably
  detected from inside Docker Desktop; unknown ownership fails closed. Do not silently change Mac
  sleep/power, Ollama or VPN settings.

## C. Browser contracts

Retain existing `/v1` read routes, submit/continue/cancel, uploads and detail URLs where possible.
Validate UUIDs, field types, JSON depth, size, paging, and authorization. Opaque IDs replace paths.
Return versioned DTOs, stable error codes, and no raw stack trace. Browser sends session cookie;
mutation requests include CSRF token. Streams authenticate on connect and terminate on revoked or
expired auth. Reject cross-origin/referrer mismatch and non-empty unapproved Origin even on loopback.
Login rate limit, cookie rotation and short idle/session expiry are part of phase 2.

| Route                                                                                                                                         | Purpose / contract                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /v1/auth/login`, `POST /v1/auth/logout`, `GET /v1/auth/session`                                                                         | Local owner session (secure HttpOnly cookie, same-site strict), return safe identity/session expiry and CSRF token separately. Logout revokes streams, terminal and pending approvals.                                                                                                     |
| `GET /v1/native/status`                                                                                                                       | Enrolled runner health, protocol/Pi version, mode and capabilities. No paths or secrets.                                                                                                                                                                                                   |
| `GET /v1/native/projects`, `GET /v1/native/sessions`, `GET /v1/native/sessions/:id`                                                           | Paged authorized roots and native sessions, stable opaque IDs, branch metadata, permitted session content, running/busy state.                                                                                                                                                             |
| `POST /v1/native/sessions`, `POST /v1/native/sessions/:id/resume`, `POST /v1/native/sessions/:id/fork`                                        | Typed project/session/branch IDs, return native identity after runner acknowledgement, reject busy/version mismatch. Renaming/deletion/export get explicit scoped actions, no automatic deletion.                                                                                          |
| `POST /v1/tasks`, `POST /v1/tasks/:id/continue`, `POST /v1/tasks/:id/cancel`                                                                  | Existing shared ingest path. Add optional native session ref, idempotency key, model/thinking selection and attachment refs. Never accept a host executable or arbitrary RPC op. Task persists before dispatch.                                                                            |
| `GET /v1/tasks/:id/events`, `GET /v1/stream`                                                                                                  | Durable task/event cursor replay followed by live ordered events using SSE. Reconnect via last committed cursor, clear gap indicator if retention prevents replay. Client deduplicates rendering by stable event ID.                                                                       |
| `GET /v1/native/models`, `GET /v1/native/resources`, `GET /v1/native/commands`                                                                | Model list only includes allowed local endpoints; resources include all discovered items with enabled/compatibility status and metadata. Redact paths/credentials.                                                                                                                         |
| `POST /v1/native/sessions/:id/model`, `/thinking`, `/steer`, `/follow-up`, `/compact`                                                         | Typed operations with authoritative native state. Record control actions; prevent alternate execution path bypassing the task ledger. Model switch validates endpoint again.                                                                                                               |
| `GET /v1/native/memory`, `POST /v1/native/memory/search`                                                                                      | Native extension-supported list/search of actual memory with paging and redaction at Argus boundary. If extension lacks a browse interface, use its supported native tool through an auditable read task. No direct raw DB download. Mutations require scoped approved native tool/action. |
| `POST /v1/approvals/:id/decision`                                                                                                             | Exact pending action digest, affirmative decision or denial, CSRF and reauth for high risk. Only owner; no model-created decision. Return terminal decision and reject stale/duplicate consumption.                                                                                        |
| `POST /v1/native/dialogs/:id/answer`                                                                                                          | Respond to exact outstanding extension UI request, typed options/text/bool, sharing approval service when requested action changes state. No evaluation from input.                                                                                                                        |
| `GET /v1/native/projects/:id/files`, `GET /v1/native/files/:id`                                                                               | Root-bound handle traversal, validated metadata, safe preview/download. Mutations and worktree/Git actions use named typed commands and authorization.                                                                                                                                     |
| `POST /v1/native/terminals`, `POST /v1/native/terminals/:id/input`, `POST /v1/native/terminals/:id/resize`, `DELETE /v1/native/terminals/:id` | Explicit operator-controlled terminal lease, recent reauthentication, scoped project, byte/rate caps and output SSE. Separate from model-callable tool space. Log actions with redacted metadata.                                                                                          |
| `POST /v1/native/actions`                                                                                                                     | Only named reviewed administrative actions (rename session, file edit/move/delete, package install/update, config changes, Git/worktree operations). Typed payload for each action; no generic command/string. Audit high-impact approvals.                                                |

Add `GET /v1/pi/profile/ownership`, `POST /v1/pi/profile/acquire`, and
`POST /v1/pi/profile/release` with owner-authenticated, CSRF-protected state transitions. Release drains
and closes every profile-consuming worker process before confirming `released`; acquire requires
explicit confirmation that CLI has closed and compatible mount checks pass. Treat these operations as
audited administrative actions. No generic browser-triggered Compose/Docker control endpoint.

REST paths above are target contracts. Before implementing each route record precise Zod schemas,
status codes (400 invalid, 401 unauthorized, 403 denied, 404 missing/unowned, 409 busy/conflict, 503
runner unavailable), error codes and test cases in its task/ADR and `docs/api.md`. Existing route
semantics stay compatible until a versioned change is intentionally documented. No placeholder API is
exposed to production. The frontend works with an in-memory fake client before live endpoints land.

## D. Bridge envelope and operation allowlist

Separate listener uses only authenticated enrolled runners and a constant route list:

- `POST /bridge/v1/register` — version, runner identity, instance UUID, Pi version, capability hashes,
  supported operations. Returns epoch ID and limits, never accepts caller-supplied trust claims.
- `GET /bridge/v1/commands?cursor=<opaque>` — long poll one or a bounded batch of signed/authorized
  commands for that runner and epoch. Max 20 seconds, one active poll per runner. Heartbeat as empty
  bounded batch. Runner independently validates operation, payload, scope and policy before executing.
- `POST /bridge/v1/ack` — command ID, run ID, epoch, disposition (`accepted`, `rejected`, `started`),
  and execution start marker. Acknowledgement is distinct from successful operation.
- `POST /bridge/v1/events` — ordered, bounded event batch, runner/epoch/run identity, seq per run,
  normalized event type/payload, monotonic event cursor. Return committed cursor; re-send events only,
  never re-execute a command on retry.
- `POST /bridge/v1/heartbeat` — active sessions/operations, lease renewal and safe health values;
  malformed/nonmatching epoch rejected. Separate control-plane admin endpoint issues revoke/stop.

Type target in `shared/runner-protocol`:

```ts
interface CommandEnvelope<T> {
  protocolVersion: 1;
  runnerId: string;
  epochId: string;
  commandId: string;
  runId: string | null;
  sessionRef: string | null;
  kind: CommandKind;
  issuedAt: string;
  expiresAt: string;
  payload: T;
  approvalRef?: string;
}
interface RunnerEvent<T> {
  protocolVersion: 1;
  runnerId: string;
  epochId: string;
  runId: string;
  commandId: string;
  seq: number;
  kind: EventKind;
  occurredAt: string;
  payload: T;
}
```

Use discriminated unions and `z.strictObject` or equivalent strict Zod behavior; reject unknown keys
and operations, duplicate IDs across different payloads, inconsistent schema sizes, dates and IDs.
Allowed commands are explicit variants for `discover`, `listProjects`, `listSessions`, `readSession`,
`createSession`, `resumeSession`, `forkSession`, `submitTurn`, `abortTurn`, `steer`, `followUp`,
`setModel`, `setThinking`, `compact`, `listResources`, `listCommands`, `memorySearch`, `answerDialog`,
`approveAction`, `listFiles`, `readFile`, named file/worktree/settings/resource actions, terminal
open/input/resize/close, and `stopRunner`. No generic `exec`, arbitrary paths, arbitrary RPC,
credential export, package installation callback, or JavaScript injection. Owner terminal input is a
special audited manual lease separate from agent commands. Enable each variant only alongside tests
and scoped authorization; unsupported operation returns explicit error.

Normalized event kinds include `turn_started`, `assistant_delta`, `assistant_completed`,
`tool_requested`, `tool_started`, `tool_finished`, `approval_requested`, `approval_decided`,
`dialog_requested`, `dialog_resolved`, `usage`, `artifact`, `turn_settled`, `turn_failed`,
`turn_interrupted`, plus safe resource/session/control and terminal events. Pi event semantics are
adapted in one place. `assistant_delta` is a display event, and the persisted final message is
canonical. Raw reasoning and unbounded output are not logged. Include versioned sanitized tool and
model attribution, actual timestamps, durations, and error code. Stream text in bounded chunks.
Default limits to implement and test: 256 KiB JSON command/event, 1 MiB batch, 64 events per batch,
20-second poll, heartbeat 5 seconds, offline after 3 missed intervals, 30-second command expiry,
64 KiB terminal frame, capped buffered bytes per connection, current attachment limits (10 MiB / 4).
Make limits configurable within safe capped ranges and record changes. Do not send file bytes in
JSON events; use dedicated bounded, integrity-checked artifact transfers. Persist local pending event
spool securely with bounded retention if required; never spool a second copy of the native profile.

## E. State, Pi adapter and concurrency

1. Authenticate submit, validate session/model and capability. Persist task and inbound message in
   one transaction using an idempotency key (`operator + conversation + clientRequestId`). Return the
   task ID, enqueue exactly once, and show queued status.
2. Controller claims queue entry and emits a time-limited command for enrolled runner. Record dispatch
   identifier and intent before handing it out. Runner stores command ID and exact canonical payload
   digest before spawn. Ack/started markers distinguish accepted versus possibly executed.
3. Worker acquires profile and session ownership and starts the pinned compatible Linux Pi process with
   structured argv and real shared profile. Use `--mode rpc` and persisted sessions; drop `--no-session` for this mode. The worker Pi and host CLI use the same authoritative session files and memory stores. Use the pinned
   version's documented
   commands for new/resume/switch/fork, model and tool operations. Never guess flags or call undocumented
   API. Verify the current [RPC commands](https://docs.earendil.com/pi/latest/rpc-commands) and
   [extension UI](https://docs.earendil.com/pi/latest/rpc-extension-ui) against the actual binary.
4. Runner yields streaming events to controller plus approval/dialog requests before relevant effect.
   Argus projects each event in one transaction with receipt cursor, state and counters where needed.
   Duplicate sequence and matching digest are idempotent; conflicting duplicates, gaps or epoch mismatch
   stop the run/reconcile. Durable final text and usage use one canonical message identity; do not sum
   repeated cumulative `message_update.usage` snapshots. Distinguish observed tool results, model
   statements, pending approvals and sanitized errors.
5. Cancel queued tasks before dispatch; active cancellation sends correlated abort and waits bounded
   settled signal. Timeout, disconnect, crash or unknown acknowledgement moves running work to
   interrupted after reconciliation. Do not auto-replay a dispatched command or interrupted task.
   Safe event replay/resume of transport is permitted; operator can start a new task explicitly.
6. Release session lease only after confirmed exit/settle and per-version native rules. A stale runner
   can't execute old commands for a new epoch. Controller recovery preserves queued, never-dispatched
   tasks only; if uncertain, interrupt. For crash after a side effect but before ack, show uncertainty.

Start with one active web turn. Different native session files are browsable/resumable, but the
shared mutable profile has a single owner across the Mac CLI and worker. Pi's maintainer documents
that simultaneous CLI and web use of the same session is not supported.
[Upstream issue](https://github.com/agegr/pi-web/issues/632). A fork can isolate a session transcript
but cannot guarantee safety of an independently shared memory DB. Use explicit `released`, `browser`,
`cli`, `uncertain` ownership with durable lease/epoch and stop-before-handoff. Never assume container
PID checks, file mtime, or a cross-VM lock prove a host CLI stopped. Existing CLI use is coordinated by
the owner using Compose and an optional reviewed shell helper. No auto-acquire on restart. For SQLite
stores do not share concurrent WAL connections across VM and host; closed-store sequential data
visibility and integrity must be proven with the actual extension/storage layout using synthetic
fixtures. If unsafe, implement supported single-writer service access or pause live integration.
See [Shared profile and handoff](SHARED_PI_PROFILE_AND_HANDOFF.md). A manually opened terminal must
also close at release to prevent retained shared file handles.

## F. Shared profile, resources, paths and environment

- Operator selects actual host Pi profile path (`PI_CODING_AGENT_DIR`, custom settings or verified
  location), host Pi version and applicable resource roots. Worker executes a pinned compatible Linux
  Pi, never the Darwin executable or host `node_modules`. Align session schemas, resolve exact paths,
  and map project root paths to compatible absolute container paths to preserve session discovery.
  Use approved read-only resource/config mounts and narrowly scoped writable session/memory mounts,
  separate worker-only Linux caches/dependencies, minimal environment and explicit required secret
  injection. Do not source host login scripts or mount home/SSH/socket. Some packages may include
  native dependencies or external absolute paths; adapt the worker resolution without editing host
  package trees. See [Shared profile and handoff](SHARED_PI_PROFILE_AND_HANDOFF.md).
- All actual skills, packages, extensions, commands, configuration, session records, memory/search/
  recall and normal writes remain discoverable through the shared profile. Show active, disabled,
  incompatible or review-required status with exact reasons; detect executable drift. Normal record
  writes use Pi/extension-supported interfaces. Explicit config and package maintenance occurs with
  worker and CLI released, reviewed narrow writes or owner CLI operations, followed by verified reopen.
  Never return credentials from profile. Use canonical approved roots and opaque browser handles.
- File/workspace resolution uses canonical approved roots, ancestor checks, symlink and traversal
  checks, safe opening, file caps, MIME checks and careful TOCTOU handling with file descriptors or
  equivalent supported controls. Explicitly select real root/cwd for creation. Config/memory/session
  access goes through native-supported resource operations; raw browse endpoints must not expose auth
  files or Argus identity data. Normal Pi tool access reflects granted owner authority with policy
  mediation. Existing owner projects may include paths and secrets; display/redaction remains scoped.
- Container terminal uses a reviewed PTY backend (e.g. audited and pinned `node-pty` only after intake) and
  a known shell executable with bounded lifecycle. Owner manually types into terminal after recent
  reauth and explicit session grant. Never route model output directly into terminal input. Preserve
  UX with resize, scrollback, disconnect, cancel/close and no browser clipboard/escape injection
  side effects. Terminal output is sensitive; private viewing, bounded redacted audit metadata.

## G. Data model and migration

Existing migrations v1 and v2 are immutable. SQLite continues WAL/FTS/store ownership. Add sequential
migrations with actual next number at implementation; never overwrite existing columns/rows. Initial
target tables/columns (names can be adjusted in implementing ADR without dropping semantics):

| Entity                      | Key / required semantics                                                                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `native_sessions`           | Stable opaque ref + runner/profile ID + native session ID, branch/parent metadata, project ID, last observed timestamp/availability. Keep native path only in runner registry, not public DB fields. |
| `task_dispatches`           | One dispatch ID per attempt, task/execution FK, command and epoch IDs, payload digest, status/ack timestamps, unique idempotence.                                                                    |
| `runner_event_receipts`     | Unique `(runner, epoch, run, seq)` + event digest, committed timestamp, FK to execution when applicable. Supports deduplication/ordered replay.                                                      |
| `browser_sessions`          | Hashed session secret/reference, identity, expiry/revocation, CSRF data stored safely; no raw token in logs.                                                                                         |
| `runner_enrollments`        | Runner ID, device certificate fingerprint, policy version, revoked time, capability metadata. Private key never stored in SQLite.                                                                    |
| `approvals` additive fields | Scoped action hash, tool/command/target, run/session/epoch, actor, expiry, consumption timestamp, decision metadata. Existing rows continue readable. Consume once transactionally.                  |
| `security_audit`            | Redacted action type, scope IDs, result, actor, timestamp, reason code, correlation and optional safe display summary. No raw private profile data.                                                  |

Keep legacy conversations/tasks/executions/events/messages/attachments/status history including
`source='discord'`, `guild_id`, `channel_id`. Add native identity mapping using nullable columns or
join table; preserve legacy `/v1` route DTOs. Native Pi session is conversation source of truth, so
Argus stores only the privacy-reviewed redacted operational projection and explicitly authorized
content. Avoid duplicating all pre-existing session/memory data in Argus. Browse existing native
history on demand (page from Pi worker, only while profile ownership permits it); historical native token usage may be queried from Pi
session metadata and shown as separate labeled provenance. Argus statistics count Argus-dispatched
turns once, including all former web/Discord data. Optional historical native metrics import must
never double-count an Argus-linked execution, fabricate elapsed data or require raw record replication.
Native CLI-only activity can appear through a separately labeled native-history view with available
usage. Compare before/after counts by source, task status, model, period, token fields, tool counts,
attachments/hash and audit transitions using stable fixture. Backups/restores use synthetic or
operator-protected storage outside repository; never share personal records in progress evidence.
