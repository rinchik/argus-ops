# Phase 4 — Containerized Pi execution and safety gates

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_4_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture E–F, [X2, X3, X5](../plans/EXECUTION_EDGE_CASES_AND_GATES.md), security S4–S5, Pi official RPC/extension docs. Use reviewed pinned compatible Linux Pi only inside worker with a synthetic shared profile and fake
local model endpoint. Existing host CLI is used only for synthetic handoff checks. No owner profile before phase 9.

- [x] **04.1 — Compatible container Pi adapter.** `worker/src/pi-process.ts`, existing `src/pi/framing.ts`
      and `events.ts` reuse/extract: verify pinned Linux worker version vs host CLI with throwaway profile; spawn documented
      persisted RPC, version-appropriate offline/startup flags, reviewed resource trust and explicit compatible profile/session path, structured argv, explicit cwd/profile and minimal env, LF framing, bounded stderr,
      readiness and signals. Test worker package process fixture including U+2028/U+2029 and partial lines.
      **Pass:** V30 startup with compatible version, resource package/trust/auto-install checks, synthetic Pi `get_state`/version, no --no-session in shared mode, old `test/pi-client.test.ts`
      and framing tests pass; fake secrets not leaked. Record Pi compatibility ADR and actual commands.
- [x] **04.2 — Session registry and ownership.** `worker/src/session-registry.ts`,
      `src/sessions/manager.ts`: use verified native stable session IDs and real session files, structured
      list/new/resume/fork, session lock plus profile ownership as specified in shared profile plan. Start one active turn.
      Add native session tests and `backend test/session-manager.test.ts`. **Pass:** V15 same-session overlap rejected, idle exit preserves shared history, no mtime-only lock claim.
      Profile-wide CLI ownership implemented separately in 04.8.
- [x] **04.3 — Local provider policy.** `worker/src/egress-policy.ts`, `policy.ts`,
      `src/config/index.ts`, shared schemas: enumerate allowed local endpoints/models and input modality,
      validate saved-session providers and all model/auxiliary requests. Use worker-only endpoint mapping
      for host loopback Ollama/services while preserving the actual host settings on disk. Test fake local success and cloud,
      fallback, redirect, external discovery/embedding/title/summary rejection. **Pass:** V13 model policy
      test, no secret output, exact endpoints configurable; matching configured local model and host-loopback endpoint mapping, no global Ollama/config changes.
- [x] **04.4 — Technical egress enforcement.** Implement `pi-egress` restricted Compose network and reviewed scoped gateway (X3), no host firewall agent.
      Prove worker restrictions with fake services: direct socket, proxies, DNS,
      redirects, external retrieval endpoint rules, explicit approved Ollama method/path/model contracts, deny model management, proxy CONNECT and extension provider bypass. Implement scoped adapter/
      policy and an acceptance test harness; no production firewall changes. **Pass:** V13/V14 evidence
      for tested worker restriction, actual mechanism and setup documented; if no enforceable path, block
      phase 9 and record operator decision instead of weakening the global local-inference rule.
- [x] **04.5 — Approval policy and persistence.** `src/db/migrations.ts`, `src/db/store.ts`,
      `src/tasks/approvals.ts`, `src/api/routes/approvals.ts`, shared protocol: additive approval fields,
      pending/decide/consume with exact canonical action digest, epoch/run scope, expiry, one-use,
      reauth/audit, controller auth route. Unit/API tests `test/approvals.test.ts` and redaction fixtures.
      **Pass:** V11–12 forged/expired/modified/reused decisions denied. Exercise X5 revocation before
      and after grant issuance, including a lost reply. Historical approvals remain readable.
- [x] **04.6 — Native Pi execution-point gate.** `worker/src/pi-extension/`, `policy.ts`,
      `pi-process.ts`: verify pinned worker Pi tool-call interception and hook order, nested tools, custom
      commands and argument mutation. Implement exact approval/deny, reviewed safe read commands, unknown
      tool classification; state-changing effects wait. Fixture has destructive marker action, nested and
      altered args. Classify existing extension capability categories without loading real profile. **Pass:**
      V11/12/16 gates block fake destructive effect, approved action exactly once, denial/timeout/cancel
      safe. No start without a valid one-use grant. No bypass for extension commands. Verify the real
      manual terminal boundary in 06.3. Residual shared-data and extension trust recorded; unknown
      mechanism blocked, no claim of OS sandboxing.
- [x] **04.6a — Classify Pi command and retry surfaces.** `worker/src/policy.ts`,
      `worker/src/pi-process.ts`, command DTOs and fake extension fixtures: implement exact `prompt`
      disposition handling, reviewed slash commands and allowed skill/template expansion, reject unknown
      extension commands, direct `!`/`!!` shell shortcuts, `/share`, `/bug` upload, installers/updaters,
      raw RPC, cloud login/model or unsupported independent agent work. Verify documented Pi `clear_queue`,
      abort and auto-retry semantics against pinned binary. Control automatic retry safely; no hidden
      immediate extension call while active run. Record command outcomes/independent work correlation.
      **Pass:** V30/V33 no unintended tool start from slash/queued/handled commands; known safe command
      completes with typed outcome/audit and no fake usage; verify exact version behavior using [X5](../plans/EXECUTION_EDGE_CASES_AND_GATES.md).
- [x] **04.7 — Lifecycle and abort recovery.** `src/pi/native-engine.ts`, `src/tasks/manager.ts`,
      runner process supervisor: prevent old `agent_settled` satisfying new turn, ack/disconnect/timeouts,
      clear Pi pending queue before abort, kill bounded child process tree, pending approvals,
      signal readiness for release only after confirmed native close and no hidden continuation.
      Use a fake ownership transition here. Tests
      `backend test/task-manager.test.ts`, `test/runner-recovery.test.ts`, native failure fixture.
      **Pass:** V21/22/26 crash-after-effect never replayed, never-dispatched queue paused on profile release, old active/possibly-started never replayed, canceled task cannot
      later settle incorrectly. Synthetic native RPC local model smoke only; phase 4 ADR/security gate.

- [x] **04.8 — Profile-wide acquire/release and CLI handoff.** Add `worker/src/profile-ownership.ts`,
      `src/sessions/profile-ownership.ts`, `src/db/migrations.ts`, `src/db/store.ts`,
      `src/api/routes/pi-profile.ts` and Compose lifecycle docs.
      Implement controller ownership journal `released/browser/cli/uncertain`, matching nonce/epoch, authenticated acquire after owner confirms
      CLI closed, drain/close all worker Pi/extension/terminal handles, explicit release and no automatic
      acquire after restart, and reject work while CLI owns profile. Use a fake fence for these
      state transition tests only. Keep live access disabled. Test `test/profile-ownership.test.ts`
      and worker shutdown fixture. **Pass:** V15 ownership cases reject unknown/overlap, drain closes
      processes, interrupted release stays uncertain. Helper and actual fence belong to 04.8a,
      V28 store checks to 04.9.
- [x] **04.8a — Cooperative cross-context fence and CLI helper.** Implement atomic acquisition on
      dedicated shared coordination dir, nonce/owner and immutable generation metadata, journal/fence
      agreement and safe release. Test actual Docker Desktop file-sharing mode for atomicity and races;
      no time/PID-based stale break, mismatch/uncertain fails closed. `scripts/pi-handoff.sh` uses only
      existing shell, Compose and host Pi; verifies clean browser stop/release, holds CLI fence, preserves
      exit status/signals and refuses to release on uncertain closure. No auto-start on CLI exit. Manual
      path requires verified clean worker stop and explicit CLI confirmation. **Pass:** V32 test races,
      interrupted acquire/release, controller restart, stale fence, helper exits/signal and optional
      unwrapped CLI workflow instructions. If cross-VM atomicity cannot be verified, only proven
      stopped-worker manual path with operator confirmation; otherwise live profile blocked. See shared
      profile P4 and [ADR-0026](../../../../../docs/decisions/ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md).
- [x] **04.9 — Cross-VM store qualification.** Using matched pinned Linux worker and existing host CLI
      with disposable same-layout profile, test real formats and extensions against synthetic session and
      memory data. Inventory SQLite/WAL, file locks, UID/GID, atomic writes and path mapping. Sequentially
      write/close/checkpoint through supported native APIs, reopen other runtime, read/write/reopen, compare
      IDs/records and integrity; simulate unclean release, verify denial until safe recovery. Never open
      shared mutable WAL concurrently; no journal-mode change or raw DB manipulation of personal stores.
      **Pass:** V28 supported store compatibility and exact commands recorded, no new host dependencies,
      unresolved store risks block real mount. See [shared profile P4–P5](../plans/SHARED_PI_PROFILE_AND_HANDOFF.md).

## Runtime integration gate (reopened before Phase 9)

Phase 8 tested isolated modules and image builds. The deployed entry points did not establish the
native execution path. Complete these cards with synthetic fixtures before attaching a personal profile.
Read X2–X5 and the shared profile P4–P5 sections for every affected boundary.

- [x] **04.9a — Preflight safety corrections.** Consolidate mount validators, allow scoped Mac paths,
      reject broad/sensitive and overlapping mounts, and prevent enabled pilot entry points from starting
      incomplete services. The execution server must receive an explicit process adapter. Test that worker,
      relay and control plane refuse incomplete startup and the 1.x control plane still composes.
- [x] **04.9b — Real Pi process and typed worker composition.** Split into 04.9b1–04.9b4 below;
      parent closes only when all children pass. Original scope: route validated command and actual
      prompt/session data to the pinned Pi process; qualify version-specific flags, readiness, session
      mapping, tool interception, local provider policy and shutdown; enforce the verified lease at
      effect time, mandatory mTLS peer identity, bounded input, durable dedup and cursor ack/replay.
      Pass V11–16, V21–22, V26, V30–33 with synthetic native RPC and real pinned Pi. The
      independent review verified the 09.0c synthetic fixture workflow. The implementation cards
      are recorded. Remaining launch-specific acceptance is consolidated in
      [09.1a1–a3](PHASE_09_TASKS.md), including a current Pi pin. Resume there before any real
      attachment; do not repeat completed fixture work.
- [x] **04.9b1 — Blocking tool-call gate.** Replace async abort on `tool_execution_start` with the
      pinned Pi `tool_call` extension hook consulting a loopback-only worker gate server (token,
      bounded body, one-use grants, fail closed). Prove with real Pi 1.10 + synthetic local model
      that an ungranted destructive `bash` marker effect cannot execute, and a safe read can.
- [x] **04.9b2 — Real ownership fence and manifest.** Worker reads the cooperative fence record
      and durable ownership journal file (epoch + nonce hash) fresh on every check; verify before
      spawning Pi and per command (request epoch must match journal epoch). Restore mandatory
      manifest validation when configured; require non-empty provider endpoint/model allowlists.
- [x] **04.9b3 — Correlated RPC, single turn, journal honesty.** Id-correlated responses;
      session reopen via `switch_session` by file path, `set_model` from allowlist, prompt
      disposition handling; single active turn; text-only deltas (never thinking); process-exit
      correlation. Command journal: only a confirmed Pi acceptance marks done; interrupted
      commands stay uncertain and are never replayed.
- [x] **04.9b4 — Local-model enforcement in the Pi path.** Default/turn/saved-session models
      validated against the allowlist in the actual execution path (get_state check before prompt);
      no unconditional `--approve` (explicit trust flag only); gateway/allowlist failure denies.
- [x] **04.9c — Typed relay dispatch and bridge integration.** Inspect `relay/src/main.ts`,
      `bridge-client.ts`, `execution-client.ts`, `src/bridge/listener.ts`, and durable command/event store.
      Connect authenticated register/heartbeat, command claim/dispatch/ack and scoped event recovery.
      Use idempotent delivery and epoch fencing. Reject identity mismatch and unknown operations. Test
      reconnect, lost acknowledgment, cancellation, and crash-after-effect as specified in X2.
- [x] **04.9d — Native control plane composition.** Inspect `src/app.ts`, `src/api/server.ts`,
      native engine and route dependency construction. Wire native sessions, turns, resources, approvals,
      handoff, artifact/terminal and operations routes to the actual relay pipeline. In native pilot mode
      disable legacy Pi and Discord execution. Keep the 1.x history and metrics readable. Validate
      startup/shutdown and API authorization with actual composed dependencies.
- [x] **04.9e — Integrated Compose qualification.** Build a synthetic-only, isolated Compose pilot
      with actual service entry points, pinned compatible Pi, scoped local model fixture, reviewed
      synthetic extension and session/memory stores. Prove browser-to-Pi-to-browser prompt/response,
      actual tool authorization, epoch/replay recovery, CLI handoff and store round trips. Verify network
      restrictions from the worker and credential isolation. Resolve the host/container version mismatch,
      record cross-VM storage results and refresh the Phase 8 qualification decision. Investigate the
      npm audit warnings (moderate and critical) seen in isolated builds and resolve or document actual
      runtime exposure. Remove the pilot
      startup guards only as part of the tested composition. No personal mounts or live service pause.

### Independent verification follow-up (04.9e1–04.9e6)

The 8ce6ffd handoff proves real Pi transport in a synthetic in-process integration test and a basic
Compose chat exchange. Independent review found gaps in isolation, handoff, policy enforcement and
browser/session composition. Complete the following bounded cards in order. Keep the 04.9e parent
open until 04.9e6 passes. These are corrections to existing acceptance requirements. Phase 9.0 SSH
work and owner-profile attachment remain later checkpoints. Codex verifies and coordinates; the local
model implements the cards. See the [Phase 4 independent review](../progress/phases/PHASE_4_IMPLEMENTATION.md#independent-verification-of-04.9e).

- [x] **04.9e1 — Safe synthetic Compose pilot and truthful fixture assertions.** Repair
      `scripts/pilot-smoke.sh`, `compose.pilot.yaml`, `docker/fake-model/server.mjs` and the isolation
      wrapper. The pilot overlay currently inherits the real `.env` and default host workspace from
      `compose.yaml`; stage only tracked/intended source and use explicit synthetic configuration,
      fixture mounts, unique isolated Compose project/images and rendered topology assertions before
      startup. Keep credential dirs separate by service; use distinct relay bridge/execution client
      identities and separate worker and bridge server keys. The worker must possess no relay key.
      Eliminate shared cert-directory mounts and don't build secrets into images. Require a synthetic
      mount manifest and scope writable state. The fake model currently stringifies a content-block
      array to `[object Object]`, so `[tool]` does not actually request the destructive marker. Parse
      the text blocks and prove the tool attempt occurred, was denied, and an explicit successful
      worker-side negative file check returned. Treat a failed status/exec/API call as a failure.
      **Pass:** real pinned Pi replies with the expected text, actual marker attempt and gate denial
      are evidenced, no marker, isolation and identity separation proven, full verify green.
- [x] **04.9e2 — Safe browser/CLI ownership lifecycle.** Inspect `src/api/routes/pi-profile.ts`,
      `src/sessions/profile-ownership.ts`, `worker/src/main.ts`, `worker/src/runtime.ts`, and the
      CLI handoff helper. Release currently removes the fence without stopping Pi; the worker
      checks its lease at initial spawn and command admission only. Deny new work immediately when
      release begins; drain and fully close Pi, extensions and terminal/memory handles; require a
      verified worker shutdown acknowledgment before marking released or allowing CLI ownership.
      Mismatch, timeout or crash remains uncertain. Keep coordination files non-writable by the
      worker; verify live ownership and epoch at the tool effect point. Handle reacquire with a fresh
      worker process and epoch. Wire genuine relay/worker readiness, since `config.bridge.enabled`
      currently reports connected even when the relay is absent. **Pass:** synthetic Compose test
      acquire → chat → release → process closed → CLI handoff → browser reacquire; stale epoch and
      release/crash races fail closed, no concurrent mutable store access.
- [x] **04.9e3 — Local-inference endpoint enforcement.** `worker/src/runtime.ts` loads the endpoint
      allowlist but only passes model IDs to the RPC path; the latter accepts model-name suffixes and
      skips validation if state.model is absent. Validate actual provider, exact endpoint and full
      model identity before and during inference. The pilot connects to `fake-model` directly over
      the internal worker-egress network after CONNECT rejection; this proves fixture connectivity
      but not the required scoped gateway for existing Mac Ollama. Provide a reviewed, exact
      local-endpoint gateway path compatible with the pinned Pi client and preserve host config.
      No unrestricted CONNECT or generic proxy, no direct bypass. **Pass:** real Pi synthetic local
      request succeeds through the scoped gateway; alternate provider with same model ID, model
      switches, saved cloud endpoint, missing model state, extension auxiliary inference, redirects,
      nested subprocess/direct socket bypass and external inference all denied. Test V13/V14.
- [x] **04.9e4 — Approval, cancellation and event recovery.** Wire the existing one-use approval
      store through the typed relay/worker grant path (the runtime currently defaults to denying
      every non-safe-read tool). Validate read-path scope; bind approved actions to actual run/epoch,
      exact args, expiry and active ownership. Implement valid correlated abort/clear-queue commands
      with current epoch; `NativeEngine.abort` currently enqueues empty payloads and a fixed epoch.
      Treat run.error/rejected dispatch as terminal failure; clear accumulated text on all exits.
      Recover active-run cursors and pending acknowledgments across a relay restart during a run;
      the current integration restarts only after a completed run. **Pass:** real marker denied
      before approval, approved harmless marker once, forged/revoked grant denied, cancel settles
      without continuation, relay restart mid-stream preserves ordered results/cursors and never
      replays uncertain effects. Verify actual worker status when relay is disconnected.
- [x] **04.9e5 — Native browser and session integration.** `web/src/pages/Chat.tsx` still submits
      legacy web tasks and polls messages, `Sidebar` defaults to a mock port, and the native UI
      components are not mounted with real data. `NativeEngine.prompt` uses a fixed `native-session`
      ID; `NativeDispatch` does not pass selected model/session to the actual engine; `TaskManager`
      creates fresh sessions and injects Argus transcript as context. Wire the real native browser
      chat/session/model flow and existing resource, file/media, terminal, approvals and memory
      panels to authenticated native worker-backed routes. Resolve opaque refs server-side and use
      the native session ID returned by Pi; reopen the same session across independent browser turns.
      Native Pi owns its own context; keep Argus stats/history/audit without reinjecting transcripts.
      Show genuine streamed text, progress, code formatting and usable tool results. Existing UI
      modules and APIs should be reused. Split this card into small session/API and UI subcards if
      necessary. **Pass:** authenticated synthetic browser interactions select a native session and
      local model, follow up with same Pi session header, demonstrate actual profile resource and
      memory fixture views, safe file/terminal operations, approvals, cancel/reconnect and dashboard
      updates; no mock/default port in actual native routes and no raw reasoning persistence.
- [x] **04.9e6 — Record requalification test evidence.** Run full `./scripts/verify.sh`, opt-in real Pi pipeline
      test and the corrected isolated Compose pilot, plus actual browser tests from 04.9e5. Record
      redacted evidence for 04.9e1–04.9e5 and refresh Phase 8 and the progress index. Resolve runtime
      dependency audit limitations or document verified mitigation for the precise advisory; no
      force upgrades. Close 04.9b and 04.9e parents and Phase 4 only after all applicable synthetic
      acceptance checks pass. **Pass:** functional private-browser MVP using synthetic profile/model
      with enforced local-only inference, correct session continuity, approvals, shutdown and
      history/metrics. Next card 09.0a (synthetic SSH preparation); personal profile/credentials and
      real infrastructure stay untouched until later owner-authorized live scope.

### 04.9e7 — Final synthetic MVP acceptance gaps (review of e54a740)

Keep the verified transport, real tool hook and existing implementation. The full suite, real-Pi
pipeline and staged pilot now pass. An independent synthetic network probe nevertheless reached
`/api/pull` with an unapproved model through both direct TCP and the CONNECT tunnel (HTTP 200).
The browser session list returned zero mappings during the running pilot. Source inspection confirms
missing wiring below. Implement the following small slices using failing end-to-end regression
checks first; do not substitute mocked route tests for actual Compose evidence. After these pass,
continue immediately with 09.0a–09.0b (synthetic SSH MVP), then hand off to Codex before 09.1.

- [x] **04.9e7a — Real egress and mount isolation.** Make `scripts/pilot-smoke.sh` self-contained:
      clear inherited app/Compose variables, supply staged synthetic workspace, remove live `.env`
      inheritance and verify every source mount/build path (the independent run used a cleared
      environment and an extra disposable workspace). Pilot worker still mounts the whole profile
      and fence writable and lacks a manifest. Enforce real scoped mount checks before opening Pi;
      keep fence/journal controller-writable only. Protect private key paths from model reads.
      Replace byte-transparent model CONNECT with a scoped application-protocol gateway that
      checks model, provider, destination, method and path on every inference request. Keep worker
      and upstream model on separate networks so direct access cannot bypass policy. Use pinned
      upstream IP after resolution; preserve the owner profile and Ollama configuration. **Pass:**
      real Pi chat succeeds via gateway; raw/direct socket attempts and `/api/pull`, unapproved
      model, auxiliary and external-provider requests fail without reaching the fake upstream.
- [x] **04.9e7b — Real approval and handoff workflow.** `RunnerSupervisor.stop()` can resolve
      `uncertain` and execution-server still reports shutdown success; worker startup and relay
      epoch are one-shot. Require confirmed close of all Pi/extension handles before releasing the
      fence, then fresh worker/epoch on reacquire and actual worker health. The CLI helper must
      coordinate the journal. `ToolGate` denies immediately and has no production pending-approval
      request path; `GrantStore.consume` ignores epoch and the approval route does not consume the
      exact durable grant. Wire actual pending request → authenticated decision → one-use exact
      run/epoch/action grant at the blocking tool boundary. Keep denied/expired/revoked or altered
      actions effect-free and command recovery/cancel safe. **Pass:** actual Compose acquire →
      chat → release with verified child closed → reacquire and chat; uncertain close blocks release;
      browser/API approves a requested harmless marker exactly once, denial/expired/stale-epoch
      grants cannot create the marker. Use the actual relay and Pi here, not FakeRelayWorker.
- [x] **04.9e7c — Real native browser chat and profile providers.** The current chat session selector
      reads DB mappings, yet worker discovery and native ID reconciliation are missing; create/fork
      routes invent identifiers. Wire actual worker session discovery and stable opaque mapping; new
      and resumed turns must use the Pi-issued header ID, unknown resume fails instead of silently
      creating a new session. Chat currently polls a single Argus conversation, does not use the
      native stream hook and does not submit a selected model. Connect session/model selection,
      streaming text and tool progress, ownership/approval controls and existing native components
      to the real pipeline and preserve per-session history and Argus statistics. Implement real
      worker-backed resource/skill/extension and shared-memory fixture views through typed routes;
      file/media/terminal providers must either work through the scoped worker or visibly report
      unavailable. Keep any optional remaining panel parity explicitly open for 09.5, never display
      fabricated data. **Pass:** real staged Compose with synthetic existing Pi session and memory
      fixture; authenticated browser/API discovers and selects it, two turns append to the same Pi
      file without transcript injection, chosen model and resources/memory are actually used,
      streamed output uses Markdown and syntax-highlighted code with copy controls, and statistics
      are retained. Record actual service/browser
      results plus full verify and real-Pi pipeline; update Phase 8/progress index and close Phase 4
      only when 04.9e7a–c pass. Continue 09.0a–b in synthetic scope; stop before 09.1.
