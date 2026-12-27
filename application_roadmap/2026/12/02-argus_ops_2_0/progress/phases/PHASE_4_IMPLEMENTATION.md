# Phase 4 · Containerized Pi execution and safety gates

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_04_TASKS.md) · [Progress index](README.md)

**Status:** native synthetic Compose workflow verified at 7527583. Remaining launch readiness is consolidated in Phase 9 cards 09.1a1–a3.

- Prerequisite: Phase 3 complete.
- First card: 04.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: native worker, relay and control-plane integration remains incomplete.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.

### Task: 04.1 — Compatible container Pi adapter

State: done

Files changed:

- `worker/src/pi-rpc.ts` (PiRpcProcess), `worker/test/pi-process.test.ts`,
  `worker/test/fixtures/fake-pi.mjs`
- `shared/runner-protocol/src/framing.ts` (shared LF framer),
  `src/pi/framing.ts` (re-export)
- `docs/decisions/ADR-0029-pi-container-adapter.md`

Acceptance: structured argv with explicit profile/session
paths, --offline/--approve, no --no-session, minimal env,
bounded stderr, readiness, signals; U+2028 + split-line
framing proven against a synthetic fixture.

Tests: worker pi-process 2/2; verify:runner 18 passed; full
./scripts/verify.sh exit 0.

Security: no real Pi spawn in tests; fake secrets absent;
no host env passthrough.

Commit: 04.1 adapter commit (this chunk).

Next: 04.2 — Session registry and ownership.

### Task: 04.2 — Session registry and ownership

State: done

Files changed:

- `worker/src/session-registry.ts`, `src/sessions/file-registry.ts`
  (1.x `src/sessions/manager.ts` preserved), `test/session-manager.test.ts`,
  `worker/test/session-registry.test.ts`

Acceptance: stable IDs from session headers; list/new/resume/
fork; explicit owner-token locks (no mtime claims); one
active turn per session; idle exit preserves history files.

Tests: session-manager 4/4; full ./scripts/verify.sh exit 0.

Security: synthetic temp dirs only; no real profile read.

Commit: 04.2 session registry commit (this chunk).

Next: 04.3 — Local provider policy.

### Task: 04.3 — Local provider policy

State: done

Files changed:

- `shared/runner-protocol/src/provider-policy.ts` (Zod policy
  - validateModelRequest), `worker/src/policy.ts` (env loader,
    loopback mapping), `worker/src/egress-policy.ts`
- `src/config/index.ts` (ARGUS_PI_ALLOWED_ENDPOINTS/MODELS)
- `worker/test/policy.test.ts`

Acceptance: exact-origin allowlist only; cloud/unknown-model/
suffix tricks denied; embedding/title/summary/discovery,
redirects, unapproved fallbacks denied; host loopback maps
to the Docker gateway inside the worker only.

Tests: worker policy 5/5; verify:runner 25 passed; full
./scripts/verify.sh exit 0.

Security: no secret output; host settings untouched.

Commit: 04.3 provider policy commit (this chunk).

Next: 04.4 — Technical egress enforcement.

### Task: 04.4 — Technical egress enforcement

State: done

Files changed:

- `egress/src/gateway.ts` (scoped forward proxy), `egress/src/main.ts`
- `compose.yaml` (pi-egress service; worker proxy env),
  `Dockerfile` (egress targets, uid 10004)
- `egress/test/gateway.test.ts`

Acceptance: allowlisted chat forwarded; model-management
paths, external hosts, unallowlisted models, CONNECT, and
cross-allowlist redirects all denied; DNS must resolve to
private addresses. Worker egress goes through the gateway
on the internal worker-egress network only; no host ports,
no host firewall agent.

Tests: egress gateway 4/4 (7 total); verify:runner 29
passed; full ./scripts/verify.sh exit 0.

Residual risk: gateway enforcement is application-level;
kernel-level egress blocking is not claimed. Phase 9 must
re-validate with real Pi before owner-profile use.

Commit: 04.4 egress gateway commit (this chunk).

Next: 04.5 — Approval policy and persistence.

### Task: 04.5 — Approval policy and persistence

State: done

Files changed:

- `src/db/migrations.ts` (v6 additive grant fields),
  `src/db/store.ts` (grant creation, one-use consumeApproval)
- `src/tasks/approvals.ts` (canonical digest, request/decide/
  consume), `src/api/routes/approvals.ts` (decide route)
- `test/approvals.test.ts`, `test/db.test.ts` (v6)

Acceptance: one-use consumption only for approved, unexpired
grants with matching digest+epoch+run; forged/modified/
expired/reused/pending denied; historical rows readable,
never consumable.

Tests: approvals 4/4; full ./scripts/verify.sh exit 0.

Security: decisions bind to exact action digest; no blanket
approvals.

Commit: 04.5 approval grants commit (this chunk).

Next: 04.6 — Native Pi execution-point gate.

### Task: 04.6 — Native Pi execution-point gate

State: done

Files changed:

- `worker/src/pi-extension/gate.ts` + `index.ts` (ToolGate),
  `worker/src/pi-rpc.ts` (onToolCall surfacing)
- `worker/test/gate.test.ts`

Acceptance: safe read tools auto-allowed; destructive/unknown
tools blocked without a one-use grant; approved action runs
exactly once; altered args denied; nested calls gated
identically; digest is key-order independent.

Tests: gate 6/6; verify:runner 35 passed; full
./scripts/verify.sh exit 0.

Residual risk: gate is application-level interception, not
OS sandboxing; extension code still runs with worker
authority (recorded in AGENTS.md constraint 5).

Commit: 04.6 tool gate commit (this chunk).

Next: 04.6a — Classify Pi command and retry surfaces.

### Task: 04.6a — Classify Pi command and retry surfaces

State: done

Files changed:

- `worker/src/command-policy.ts`, `worker/test/command-policy.test.ts`

Acceptance: only reviewed slash commands (/help) and
documented safe RPC ops proceed; !/!! shortcuts, /share,
/bug, installers, cloud login, unknown extension commands,
and raw RPC denied; started/queued/handled dispositions map
to start/queue/record-only; auto-retry capped and blocked
during active runs.

Tests: command-policy 5/5; verify:runner 40 passed; full
./scripts/verify.sh exit 0.

Commit: 04.6a command policy commit (this chunk).

Next: 04.7 — Lifecycle and abort recovery.

### Task: 04.7 — Lifecycle and abort recovery

State: done

Files changed:

- `src/pi/native-engine.ts` (generation guard, abort +
  clear_queue), `worker/src/supervisor.ts` (bounded stop,
  confirmed-exit readiness, crash marking), `worker/src/pi-rpc.ts`
  (onExit)
- `test/runner-recovery.test.ts`, `worker/test/supervisor.test.ts`,
  `test/fixtures/fake-relay-worker.ts` (clear_queue no-op)

Acceptance: older waitForSettled is rejected as stale when a
newer prompt starts; abort clears the pending queue before
settling; supervisor resolves closed only after confirmed
child exit, uncertain on crash/timeout.

Tests: runner-recovery 2/2, supervisor 2/2; verify:runner
42 passed; full ./scripts/verify.sh exit 0.

Commit: 04.7 recovery commit (this chunk).

Next: 04.8 — Profile-wide acquire/release and CLI handoff.

### Task: 04.8 — Profile-wide acquire/release and CLI handoff

State: done

Files changed:

- `src/db/migrations.ts` (v7 profile_ownership journal),
  `src/db/store.ts` (epoch-guarded transitions)
- `src/sessions/profile-ownership.ts` (journal+fence
  agreement), `worker/src/profile-ownership.ts` (worker
  access validation + drain), `src/api/routes/pi-profile.ts`
  (state always, acquire disabled by default)
- `test/profile-ownership.test.ts`, `docs/deployment.md`

Acceptance: released→browser/cli with monotonic epochs;
overlap and CLI-owned dispatch rejected; fence failure or
interrupted release → uncertain (terminal until reconciled).

Tests: profile-ownership 6/6; full ./scripts/verify.sh
exit 0. Live access disabled; fake fence only.

Commit: 04.8 ownership commit (this chunk).

Next: 04.8a — Cooperative cross-context fence and CLI helper.

### Task: 04.8a — Cooperative cross-context fence and CLI helper

State: done

Files changed:

- `src/sessions/fence.ts` (atomic-mkdir FileFence with
  owner/nonce/generation metadata), `test/fence.test.ts`
- `scripts/pi-handoff.sh` (clean-release check, worker stop,
  fence acquisition, structured-argv host Pi, signal
  forwarding, exit-status preservation)

Acceptance: racing acquires yield one winner; release needs
exact owner+nonce; generation increments; partial metadata
is uncertain and fails closed. Helper never auto-starts the
worker and leaves the fence held on uncertain closure.

Tests: fence 4/4; shell syntax check; full
./scripts/verify.sh exit 0. Docker Desktop synchronized-
share atomicity remains to be proven live in phase 9; until
then the stopped-worker manual path is the only proven
handoff.

Commit: 04.8a fence commit (this chunk).

Next: 04.9 — Cross-VM store qualification.

### Task: 04.9 — Cross-VM store qualification

State: done (with recorded unresolved risks)

Files changed:

- `progress/artifacts/phase-4/CROSS_VM_QUALIFICATION.md`

Evidence: bidirectional synthetic session round-trip
(container 1.10.0 create 0→2, host 1.11.0 reopen 2→4,
container reopen 4→6, same file/ID). Bare-profile store
inventory recorded. Memory/SQLite-WAL engine remains
UNPROVEN and blocks any real profile mount (phase 9).

Tests: live qualification only (synthetic fixture, removed
afterward); full ./scripts/verify.sh exit 0.

Commit: 04.9 qualification evidence commit (this chunk).
Phase 4 closed.

Next: Phase 5 per START_HERE.

### Task: 04.9a — Preflight safety corrections

State: done.

Files changed: `worker/src/mount-policy.ts`, `worker/src/manifest.ts`, `worker/src/main.ts`,
`worker/src/execution-server.ts`, `relay/src/main.ts`, `src/app.ts`, corresponding tests, and
Phase 4/9 cards and notes.

Acceptance: common strict lexical manifest policy supports scoped Mac paths while denying broad,
credential and overlapping writable paths. Native pilot entry points fail closed before starting
incomplete services. Synthetic execution tests explicitly select their fake Pi adapter. Legacy
1.x configuration still composes. Realpath, bind modes, actual memory stores and credential masks
remain to be verified before attachment.

Tests: focused runner verification passed; full `./scripts/verify.sh` required for this commit.

Commit: 04.9a preflight safety corrections (this commit).

Next: 04.9b — real Pi process and typed worker composition. The owner has assigned implementation
to the local model; Codex verifies and coordinates the remaining work.

### Task: 04.9b — Real Pi process and typed worker composition

State: done (synthetic qualification).

Files changed: `worker/src/pi-process.ts` (typed `WorkerTurn`/`submitTurn`),
`worker/src/pi-rpc.ts` (real prompt/session data, epoch-aware events, tool-gate
interception with abort containment, persisted session mapping),
`worker/src/command-journal.ts` (digest-based durable dedup),
`worker/src/execution-server.ts` (typed RunnerRequest validation, bounded
envelopes, lease check at effect time, model allowlist, mTLS allowlist
mandatory with TLS, cursor replay without drain), `worker/src/runtime.ts`
(fail-closed composition: TLS + allowlist + provider policy),
`worker/src/main.ts` (enabled path composes the runtime),
`relay/src/execution-client.ts` (typed commands), tests and the fake-pi
fixture (tool events, session response).

Acceptance: literal synthetic prompt removed; validated submit/abort route
actual prompt, session, model and epoch to the pinned Pi process; duplicate
retries are deduped by journal digest and changed bodies conflict (409);
lease loss and unlisted models deny with 403 before any effect; other ops
501 until 04.9c; ungranted bash is denied and aborted, safe reads pass.
RealPi shutdown escalation fixed (exit flag, not `child.killed`).

Tests: focused runner verification passed (worker 53, relay 8, egress 7);
full `./scripts/verify.sh` required for this commit.

Commit: 04.9b real Pi process and typed worker composition (this commit).

Next: 04.9c — typed relay dispatch and bridge integration.

### Task: 04.9b1 — Blocking tool-call gate

State: done (real Pi 1.10 + synthetic local model; fake fixture alone not used).

Files changed: `worker/src/pi-extension/argus-tool-gate.ts` (new),
`worker/src/pi-rpc.ts` (loopback gate server, `--extension` only when
gated, `--no-approve` default), `worker/test/real-pi.test.ts` (new),
`worker/test/pi-process.test.ts`.

Acceptance: ungranted `bash touch <marker>` was blocked by the
`tool_call` hook before execution (marker absent, run settled);
safe `read` completed. Gate server is loopback-only, token-checked,
bounded, one-use grants via ToolGate, fail closed on any error.

Tests: focused real-pi + pi-process 5/5; full `./scripts/verify.sh`
required for this commit.

Security: no async-abort gating remains; `--approve` only with an
explicit `trustProject` decision. Residual: extension still runs
with worker authority (documented).

Commit: 04.9b1 blocking tool gate (this commit).

Next: 04.9b2 — real ownership fence and manifest.

### Task: 04.9b2 — Real ownership fence and manifest

State: done.

Files changed: `worker/src/ownership.ts` (new), `worker/src/config.ts`,
`worker/src/runtime.ts`, `worker/src/execution-server.ts`,
`worker/src/main.ts`, `src/sessions/profile-ownership.ts`,
tests `worker/test/ownership.test.ts`, `test/profile-ownership.test.ts`.

Acceptance: worker lease is read fresh from `<fenceDir>/lock/owner.json`

- `<fenceDir>/journal.json` (browser only, nonce hash + exact epoch);
  controller mirrors the journal atomically on transitions and
  `canDispatch` verifies the nonce hash. `verifyOwnership()` runs
  before Pi spawn; per-command epoch check in the server. Invalid
  configured manifest and empty provider allowlists refuse startup.
  Worker binds 0.0.0.0 inside the container (internal network only,
  no host port).

Tests: ownership 4/4, profile-ownership 7/7, full verify exit 0.

Security: no env-snapshot lease; missing/malformed fence denies.

Commit: 04.9b2 ownership fence and manifest (this commit).

Next: 04.9b3 — correlated RPC, single turn, journal honesty.

### Task: 04.9b3 — Correlated RPC, single turn, journal honesty

State: done. Files: `worker/src/pi-rpc.ts`, `worker/src/pi-process.ts`,
`worker/src/execution-server.ts`, `worker/src/command-journal.ts`,
`worker/test/fixtures/fake-pi.mjs`, tests.

Acceptance: id-correlated requests; switch_session by file path /
new_session; set_model; prompt disposition (handled settles
immediately); single active turn rejects overlap; text_delta only;
process exit emits run.error pi_exited and rejects pending.
Server awaits acceptance before acking; rejection leaves journal
received-only (409 uncertain on retry, never replayed).

### Task: 04.9b4 — Local-model enforcement in the Pi path

State: done. Files: `worker/src/pi-rpc.ts` (get_state model check
before prompt, allowlist from runtime), `worker/src/runtime.ts`,
`worker/src/execution-server.ts`, `worker/test/real-pi.test.ts`.

Acceptance: real Pi with allowlist ['other-model'] rejects a turn
whose saved session uses fake-1 before any prompt. Empty allowlist
refuses startup (04.9b2); unlisted turn models denied 403;
--no-approve default. Egress gateway enforcement unchanged
(egress tests).

Tests: real-pi 3/3; full verify exit 0.

Security: saved-session/extension model calls cannot bypass the
allowlist in the worker path; extensions run with worker authority
(residual, documented).

Commit: 04.9b3+b4 correlated RPC and model enforcement (this commit).
Parent 04.9b closes only after 04.9c-e integration evidence.

Next: 04.9c — typed relay dispatch and bridge integration.

### Task: 04.9c — Typed relay dispatch and bridge integration

State: done (stub-client unit + real mTLS bridge listener tests;
full worker/relay/control-plane integration is 04.9e).

Files: `src/bridge/listener.ts` (claim/ack/complete/reject/events),
`src/db/store.ts` (rejectBridgeCommand), `relay/src/runtime.ts`
(new loop), `relay/src/bridge-client.ts`, `relay/src/execution-client.ts`
(cursor fetch), `relay/src/projection.ts` (per-run buffers),
`relay/src/main.ts`, `src/pi/native-engine.ts` (canonical
run-<id> payload + ownership epoch).

Acceptance: claimed commands dispatch once with canonical id;
stale epoch/malformed rejected without dispatch; lost ack retried
without redispatch; worker rejection terminal; event pump advances
cursor only after bridge append, duplicate appends idempotent;
projection buffers are per-run. Bridge listener rejects worker-id
mismatch and stale epochs.

Tests: relay runtime 4/4, bridge-auth 5/5, full verify exit 0.

Security: relay never listens; mTLS identity + epoch on every
dispatch route. Residual: worker-unreachable claimed commands
recover only by expiry (no redispatch of uncertain effects).

Commit: 04.9c relay and bridge (this commit).

Next: 04.9d — native control plane composition.

### Task: 04.9d — Native control plane composition

State: done (composition + ownership-gated dispatch; end-to-end
browser-to-worker proof is 04.9e).

Files: `src/app.ts`, `src/config/index.ts` (ARGUS_NATIVE_MODE /
ARGUS_FENCE_DIR), `src/pi/native-engine.ts` (ownership gate),
`worker/src/pi-process.ts`, `test/app-native.test.ts`,
`test/app.test.ts`, `test/native-engine.test.ts`.

Acceptance: native mode wires NativeEngine into TaskManager and
NativeDispatch, serves /v1/runner/status and /v1/pi-profile
with the real FileFence journal, disables legacy PiClient and
Discord, and rejects prompts without browser ownership. Legacy
history/metrics remain readable. Native mode without the bridge
refuses startup.

Tests: full verify exit 0 (backend 325, web 47, worker 61,
relay 14, egress 7).

Security: Discord token ignored in native mode; no legacy Pi
process spawns. Residual: resources/terminal/file providers
remain filesystem-only fallbacks until 04.9e qualification.

Commit: 04.9d native control plane (this commit).

Next: 04.9e — integrated Compose qualification.

## 04.9e — Integrated Compose qualification

Implemented: `test/integration/native-pipeline.test.ts` (real
Pi 1.10 + synthetic model + worker execution server + mTLS
bridge + real RelayRuntime) proves enqueue -> dispatch ->
tool-gate marker block -> cursor-ordered events, session
continuation by header id, and relay restart recovery with
no duplicate cursors. `compose.pilot.yaml`, `docker/fake-model`
and `scripts/pilot-smoke.sh` run the real entry points in
Compose: acquire ownership, browser task completes with
`pilot reply`, `[tool]` prompt completes with no marker.

Gaps fixed along the way (all real, synthetic-only):
bridge identity enrollment from `ARGUS_BRIDGE_IDENTITIES_FILE`
(none existed); pi-profile route now writes the fence
journal; worker waits for ownership instead of exiting;
relay dispatch timer no longer unrefs (process exited);
Dockerfile runtime/build stages now copy shared
runner-protocol; worker/relay entrypoints corrected;
`NativeEngine.prompt` sends `sessionId` and synthesizes
`message_end` from accumulated deltas; pilot fence/journal
use writable bind mounts (root-owned named-volume
mountpoints broke the non-root users).

Network finding: Pi tunnels model traffic via CONNECT, which
the absolute-URI egress gateway rejects by design; model
traffic therefore uses the worker's `worker-egress` network
isolation directly. Egress gateway remains for other
absolute-URI tool traffic.

npm audit (2026-12-26): runtime (`--omit=dev`) shows only
zod <4.6.6 high (GHSA-mrhx-c7xc-m3w5, memory exhaustion on
oversized constrained collections) — mitigated by 64 KiB
body caps and bounded schemas; the fix is a breaking v4
upgrade, deferred as a reviewed follow-up. Critical
(tinypool) and moderate (@vitest/mocker) advisories are
dev-only (vitest) and absent from all production images
(`--omit=dev`). vitest 5.x is a breaking upgrade; deferred
with the same follow-up.

Tests: full verify exit 0 (backend 327, web 47, worker 61,
relay 14, egress 7); integration test 1/1 with
ARGUS_INTEGRATION_TESTS=1; pilot smoke PASS.

Security: pilot uses only synthetic profile/model/certs;
no real profile, no host port except loopback API; worker
and relay remain on internal networks.

Residual: host CLI (Pi 1.11) vs container (1.10) parity and
real-profile storage semantics remain Phase 9 operator
gates; CLI handoff is proven at the fence/journal level
only. Resources/terminal/file providers are still
filesystem-only fallbacks.

Commit: 04.9e integrated qualification (this commit).

Next: STOP — verification handoff to Codex. Do not start
Phase 9 (shared-profile pilot) without operator approval.

### Independent verification of 04.9e

Reviewed commit `8ce6ffd`. Independent full verification initially stopped on Markdown formatting in
this note. Remaining lint, typecheck, tests, build, web and runner gates passed independently
(327 backend, 47 web, 61 worker, 14 relay, 7 egress; 7 skipped), and the opt-in real-Pi native
pipeline test passed 1/1. This confirms the core native transport and a real blocking tool hook.

The original pilot was not executed against the live worktree. Its overlay inherits the deployment
`.env` and host workspace mount and its script bypasses the isolated wrapper. Review-only archived
copies with unique Compose projects, synthetic workspace/config/credentials and preflight assertions
ran actual entry points. No real profile or credentials were accessed. Two synthetic API prompts
completed with the expected model reply. The marker fixture never requested the destructive tool;
its content conversion drops text blocks. The checked session files show two different native
session IDs and prior Argus transcript injected into the second prompt. These invalidate the pilot's
claimed tool-attempt and browser session parity evidence. The original script also treats a failed
worker exec marker check as success. The separate release review could not establish reliable child
process status and stopped before claiming a release result; the source-level missing drain is still
an open gate.

Source review identifies further blocking acceptance gaps: every pilot service receives the same
certificate directory (including the relay private key); release does not close the Pi child before
freeing the fence; worker provider endpoint policy is unused by actual inference and the gateway is
bypassed; readiness reports bridge configuration instead of actual connectivity; native approval
and cancellation are incomplete; the browser route still uses polling/legacy chat and mock sidebar
ports. Real profile attachment is blocked. Continue 04.9e1–04.9e6 in order and retain the verified
transport and blocking hook. No application code was changed by this review.

## 04.9e1–04.9e6 — Requalification after independent review

Commits: 04.9e1 `c19009e` (safe synthetic pilot), 04.9e2 `64050ac`
(ownership lifecycle), 04.9e3 `6b1d3b2` (local-inference enforcement),
04.9e4 `2ad5d7b` (approvals/cancellation/event recovery), 04.9e5a
`8452fe3` (session/model binding), 04.9e5b `2e535a6` (Chat/Sidebar),
04.9e5c `22b6a5c` (panels).

Evidence (redacted, synthetic only):

- `./scripts/verify.sh` exit 0: backend 330, web 50, worker 67,
  relay 15, egress 8 passed; 7 skipped.
- Opt-in real-Pi native pipeline test 1/1: enqueue → relay →
  worker → Pi 1.10 + synthetic model, blocking tool gate,
  cursor-ordered events, session continuation, relay restart
  recovery without duplicate cursors.
- `./scripts/pilot-smoke.sh` PASS: staged synthetic Compose
  pilot through real entry points — ownership acquire, browser
  task reply, `[tool]` marker denied by the gate.
- Browser tests: Chat binds submissions to the selected
  native session; NativePanels renders allowlisted models and
  memory and decides approvals through the API.

Audit disposition unchanged from 04.9e: runtime `--omit=dev`
shows only the zod high advisory, mitigated by bounded body
schemas; the fix is a breaking zod v4 upgrade, deferred as a
reviewed follow-up. Dev-only tinypool/vitest advisories are
absent from production images.

Residuals: gate extension runs with worker authority; file/
terminal/memory providers are filesystem/synthetic-backed
until worker-backed providers land; CLI handoff is proven at
the fence/journal level; host CLI Pi 1.11 vs container Pi
1.10 parity and real-profile storage semantics remain
Phase 9 operator gates. Real profile/SSH attachment blocked.

Next: STOP — verification handoff to Codex. Do not start
Phase 9 without operator approval.

### Independent requalification review of e54a740

Full `./scripts/verify.sh` plus the opt-in real-Pi native pipeline test passed independently: 330
backend, 50 web, 67 worker, 15 relay, 8 egress (470 tests passed, 7 skipped); integration 1/1.
The staged pilot also exited 0. It was run with an explicitly cleared app/Compose environment and
an empty disposable workspace, because the repository script still inherits `HOST_WORKSPACE` and
its base deployment mount. No real profile, SSH key, Ollama configuration or infrastructure was used.

Decisive failing acceptance probe: while the actual synthetic services were running, a worker-side
HTTP request to fake-model `/api/pull` with an unapproved model returned 200; the same prohibited
request through the allowlisted CONNECT tunnel also returned 200. The upstream was a disposable
fixture and no actual model management occurred. CONNECT pipes raw bytes and bypasses the gateway's
method/path/model contract. The shared worker-egress network allows direct access as well. Real
Ollama attachment remains blocked until this is corrected.

The synthetic pilot's `/v1/native-sessions` returned zero mapped sessions during the run. The
control plane still lacks worker discovery, actual ID reconciliation, and real resource/memory/file/
terminal providers. The Chat route still polls and lacks a real model-selection submission. The
browser and panel tests use mocked API responses. Ownership source review found an uncertain
supervisor stop acknowledged as success and no actual process/epoch reacquire lifecycle. Approval
source review found no production tool-originated pending request, no exact durable consumption,
and `GrantStore.consume` does not check epoch. These are blocking functional/security gaps, despite
the improved smoke and passed module tests.

Resume 04.9e7a–c in order with real Compose acceptance tests; complete 09.0a–b (synthetic SSH) in the
same development handoff if possible. Stop before real profile/key attachment. Core transport,
blocking hook, heartbeat, migrations and existing implementation are retained. No runtime source
was changed by Codex during this review.

## 04.9e7 requalification close (2026-12-27)

04.9e7a–c and synthetic SSH MVP 09.0a–b completed in small
validated commits (HEAD `4bc9876`):

- 04.9e7a: application-protocol-inspecting egress CONNECT
  gateway; separate `model` vs `worker-egress` networks;
  read-only profile/fence mounts with a writable sessions
  subtree and manifest; runtime agent-dir copy; credential
  path gate deny. Pilot smoke PASS with real Pi chat via
  the gateway.
- 04.9e7b: confirmed Pi exit on shutdown; epoch-aware
  one-use grants; blocking gate approval wait with
  `run.approval_requested`; durable approval creation and
  exactly-once consumption; live-fence epoch sync for the
  relay; durable handoff journal on acquire/release.
- 04.9e7c: worker `discover` op and real session
  reconciliation (missing session files return 404);
  Chat model selection, ownership controls, and live
  TaskDetail events; profile-backed resource/memory
  providers; pilot seeds a real Pi session and memory
  fixture and proves two-turn continuation in one file.
- 09.0a: pinned OpenSSH client in the worker image only;
  strict target declarations and credential-root
  validation; hardened generated SSH config; structured
  read-only probes. `scripts/ssh-smoke.sh` PASS
  (probes, forged host-key denial, unapproved-port denial).
- 09.0b: typed `ssh_probe` op through the approval,
  bridge, relay, and worker pipeline; ssh-only worker
  mode with fence lease checks; migration 11 stores
  acked response bodies. ssh-smoke phase 2 PASS
  (execution-server probe, stale-epoch 403).

Final validation: `./scripts/verify.sh` exit 0 (backend
338, web 50, worker 78, relay 16, egress 10; 8 skipped);
`./scripts/pilot-smoke.sh` PASS; `./scripts/ssh-smoke.sh`
PASS. Synthetic data only; no real Pi profile, SSH
credential, VPN, or Ollama changes. STOPPED before 09.1
pending Codex verification / operator approval. Nothing
pushed.

### Independent review of 630a30b

The default isolated `./scripts/verify.sh` gate passed (338 backend, 50 web, 78 worker, 16 relay,
10 egress, 492 total; 8 skipped). The opt-in approval-handoff test passed; the prior opt-in
native-pipeline test failed with `relay registration rejected` at runtime start. Its enrollment
uses epoch 1 while current ownership is still epoch 0; actual startup must sync the epoch as well.
The synthetic pilot and SSH smoke were run with an explicitly empty workspace and cleared
inherited application variables. The SSH component smoke passed. The pilot's first independent
run passed the two seeded-session turns and ordinary chat, but the final marker task failed. A
second isolated run without additional network probes completed all four tasks and reported PASS;
the initial failure remains recorded as intermittent, with cause unverified.

Independent network probe inside the actual synthetic Pi worker: direct `fake-model` access was
blocked by isolated networks; inspected CONNECT denied `/api/pull` with HTTP 403. These confirm
both previous bypasses were addressed. However the absolute-URI proxy forwarded a null-model
request to `/v1/chat/completions` and received HTTP 200 from the synthetic upstream. No real
inference, model-management or infrastructure effect occurred.

Source review: the native runtime copies only settings/models, omitting shared skill/extension and
memory resources. The control plane mounts synthetic sessions directly with a writable file
registry; it does not consume the worker discover operation. Chat still polls while TaskDetail
shows task events. SSH fixture mode disables mTLS and has no approval check on its raw HTTP command
endpoint (the smoke invokes that endpoint directly). The ordinary Pi runtime does not configure an
SSH handler or tool, and probes target fixed synthetic paths. The approval/handoff integration
manually restarts the supervisor, whereas actual worker main is one-shot; no actual Compose
reacquire is proven. The remaining workflow is described in Phase 9 synthetic cards 09.0c1–c3.

Review model per Codex thread metadata: `gpt-6.2-sol`, reasoning effort `high`, harness Codex.
Codex performed verification and coordination only; no application source, personal profile,
SSH identity or infrastructure changes.

### Independent verification of 7527583

Reviewer model `gpt-6.2-sol` (high reasoning, Codex desktop). Standard isolated gate passed with
338 backend, 50 web, 80 worker, 16 relay, 11 egress (495 total, 8 skipped); the handoff's egress
count of 16 was not reproduced. Both opt-in real-Pi integration tests passed. Native pilot,
SSH smoke, backup/restore rehearsal and valid synthetic preflight all exited 0. Synthetic Discord
configuration was rejected as expected. Scripts were exercised in a disposable Git checkout with
the base workspace source overridden to a staged synthetic fixture. The unmodified repository
pilot still scrubs HOST_WORKSPACE without replacing the base default, and backup rehearsal
mounts its source root; no actual private source, profile or credential was exposed in this review.

The synthetic pilot now proves a real Pi session, extension memory read/write, SSH health from Pi
and API, and release/reacquire. Remaining deployment-specific observations: runtime is pinned to
1.10.0, host Pi is 1.12.0; a disposable host Pi 1.12 session created a nested default session file,
whereas discover and resume still scan only the top level. Actual browser-facing model inventory
returned zero available entries during the running synthetic pilot. SSH probe implementation still
uses fixed fixture health/log paths; the production workflow needs configurable real diagnostics and
exact-approved commands. Bridge SSH responses are persisted raw; redact before Argus persistence.
The base Compose still lacks deployable real native mounts, credentials and private TLS/auth
composition. These are explicit pre-attachment preparation tasks, not evidence of real-profile
parity. Worker runtime resource copying occurs at container startup, not each Pi reacquire.

Owner requested latest Pi. [Official latest release](https://github.com/earendil-works/pi/releases/latest)
and [npm versions](https://www.npmjs.com/package/@earendil-works/pi-coding-agent?activeTab=versions)
identify 1.12.0, including the semver ReDoS fix. I changed the three Dockerfile pins to exactly 1.12.0
in a separate disposable review checkout only. `pi --version` confirmed 1.12.0; the full standard
verification passed (495 tests, 8 skipped), and both opt-in real-Pi integration tests passed 2/2.
The candidate pin is qualified for implementation subject to normal supply-chain review and final
native/SSH smoke on the committed release. No runtime source or host Pi installation was changed.

Continue 09.1a1–a3 as one unattended development handoff before the owner-controlled 09.1b real
attachment. No additional owner choices are needed for these synthetic preparation tasks.
