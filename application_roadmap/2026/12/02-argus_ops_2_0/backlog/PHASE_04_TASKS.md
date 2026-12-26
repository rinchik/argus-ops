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
- [ ] **04.9b — Real Pi process and typed worker composition.** Split into 04.9b1–04.9b4 below;
      parent closes only when all children pass. Original scope: route validated command and actual
      prompt/session data to the pinned Pi process; qualify version-specific flags, readiness, session
      mapping, tool interception, local provider policy and shutdown; enforce the verified lease at
      effect time, mandatory mTLS peer identity, bounded input, durable dedup and cursor ack/replay.
      Pass V11–16, V21–22, V26, V30–33 with synthetic native RPC and real pinned Pi.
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
- [ ] **04.9d — Native control plane composition.** Inspect `src/app.ts`, `src/api/server.ts`,
      native engine and route dependency construction. Wire native sessions, turns, resources, approvals,
      handoff, artifact/terminal and operations routes to the actual relay pipeline. In native pilot mode
      disable legacy Pi and Discord execution. Keep the 1.x history and metrics readable. Validate
      startup/shutdown and API authorization with actual composed dependencies.
- [ ] **04.9e — Integrated Compose qualification.** Build a synthetic-only, isolated Compose pilot
      with actual service entry points, pinned compatible Pi, scoped local model fixture, reviewed
      synthetic extension and session/memory stores. Prove browser-to-Pi-to-browser prompt/response,
      actual tool authorization, epoch/replay recovery, CLI handoff and store round trips. Verify network
      restrictions from the worker and credential isolation. Resolve the host/container version mismatch,
      record cross-VM storage results and refresh the Phase 8 qualification decision. Investigate the
      npm audit warnings (moderate and critical) seen in isolated builds and resolve or document actual
      runtime exposure. Remove the pilot
      startup guards only as part of the tested composition. No personal mounts or live service pause.
