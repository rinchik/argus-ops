# Phase 4 — Containerized Pi execution and safety gates

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_4_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture E–F, security S4–S5, Pi official RPC/extension docs. Use reviewed pinned compatible Linux Pi only inside worker with a synthetic shared profile and fake
local model endpoint. Existing host CLI is used only for synthetic handoff checks. No owner profile before phase 9.

- [ ] **04.1 — Compatible container Pi adapter.** `worker/src/pi-process.ts`, existing `src/pi/framing.ts`
      and `events.ts` reuse/extract: verify pinned Linux worker version vs host CLI with throwaway profile; spawn documented
      persisted RPC, structured argv, explicit cwd/profile and minimal env, LF framing, bounded stderr,
      readiness and signals. Test worker package process fixture including U+2028/U+2029 and partial lines.
      **Pass:** synthetic Pi `get_state`/version, no --no-session in shared mode, old `test/pi-client.test.ts`
      and framing tests pass; fake secrets not leaked. Record Pi compatibility ADR and actual commands.
- [ ] **04.2 — Session registry and ownership.** `worker/src/session-registry.ts`,
      `src/sessions/manager.ts`: use verified native stable session IDs and real session files, structured
      list/new/resume/fork, session lock plus profile ownership as specified in shared profile plan. Start one active turn.
      Add native session tests and `backend test/session-manager.test.ts`. **Pass:** V15 same-session overlap rejected, idle exit preserves shared history, no mtime-only lock claim.
      Profile-wide CLI ownership implemented separately in 04.8.
- [ ] **04.3 — Local provider policy.** `worker/src/egress-policy.ts`, `policy.ts`,
      `src/config/index.ts`, shared schemas: enumerate allowed local endpoints/models and input modality,
      validate saved-session providers and all model/auxiliary requests. Use worker-only endpoint mapping
      for host loopback Ollama/services while preserving the actual host settings on disk. Test fake local success and cloud,
      fallback, redirect, external discovery/embedding/title/summary rejection. **Pass:** V13 model policy
      test, no secret output, exact endpoints configurable; matching configured local model and host-loopback endpoint mapping, no global Ollama/config changes.
- [ ] **04.4 — Technical egress enforcement.** Implement restricted Compose internal network and reviewed scoped egress gateway, no host firewall agent.
      Prove worker restrictions with fake services: direct socket, proxies, DNS,
      redirects, external retrieval endpoint rules, extension provider bypass. Implement scoped adapter/
      policy and an acceptance test harness; no production firewall changes. **Pass:** V13/V14 evidence
      for tested worker restriction, actual mechanism and setup documented; if no enforceable path, block
      phase 9 and record operator decision instead of weakening the global local-inference rule.
- [ ] **04.5 — Approval policy and persistence.** `src/db/migrations.ts`, `src/db/store.ts`,
      `src/tasks/approvals.ts`, `src/api/routes/approvals.ts`, shared protocol: additive approval fields,
      pending/decide/consume with exact canonical action digest, epoch/run scope, expiry, one-use,
      reauth/audit, controller auth route. Unit/API tests `test/approvals.test.ts` and redaction fixtures.
      **Pass:** V11–12 forged/expired/modified/reused decisions denied; historical approvals remain readable.
- [ ] **04.6 — Native Pi execution-point gate.** `worker/src/pi-extension/`, `policy.ts`,
      `pi-process.ts`: verify pinned worker Pi tool-call interception and hook order, nested tools, custom
      commands and argument mutation. Implement exact approval/deny, reviewed safe read commands, unknown
      tool classification; state-changing effects wait. Fixture has destructive marker action, nested and
      altered args. Classify existing extension capability categories without loading real profile. **Pass:**
      V11/12/16 gates block fake destructive effect, approved action exactly once, denial/timeout/cancel
      safe. No bypass for terminal or extension command. Residual shared-data and extension trust recorded; unknown
      mechanism blocked, no claim of OS sandboxing.
- [ ] **04.7 — Lifecycle and abort recovery.** `src/pi/native-engine.ts`, `src/tasks/manager.ts`,
      runner process supervisor: prevent old `agent_settled` satisfying new turn, ack/disconnect/timeouts,
      abort/kill bounded child process tree, pending approvals, single-session lease release. Tests
      `backend test/task-manager.test.ts`, `test/runner-recovery.test.ts`, native failure fixture.
      **Pass:** V21/22/26 crash-after-effect never replayed, queued work preserved, canceled task cannot
      later settle incorrectly. Synthetic native RPC local model smoke only; phase 4 ADR/security gate.

- [ ] **04.8 — Profile-wide acquire/release and CLI handoff.** Add `worker/src/profile-ownership.ts`,
      `src/sessions/profile-ownership.ts`, `src/db/migrations.ts`, `src/db/store.ts`,
      `src/api/routes/pi-profile.ts`, Compose lifecycle docs and optional repo-only `scripts/pi-handoff.sh`.
      Implement persisted `released/browser/cli/uncertain` state, authenticated acquire after owner confirms
      CLI closed, drain/close all worker Pi/extension/terminal handles, explicit release and no automatic
      acquire after restart, and reject work while CLI owns profile. Helper uses existing `docker compose`
      and `pi` only; no host installation or automatic alias. Test `test/profile-ownership.test.ts` and
      worker shutdown fixture. **Pass:** V15/V28 unknown/overlap rejected, safe drain closes processes,
      interrupted release uncertain, worker never resurrects behind CLI. Document explicit CLI handoff.
- [ ] **04.9 — Cross-VM store qualification.** Using matched pinned Linux worker and existing host CLI
      with disposable same-layout profile, test real formats and extensions against synthetic session and
      memory data. Inventory SQLite/WAL, file locks, UID/GID, atomic writes and path mapping. Sequentially
      write/close/checkpoint through supported native APIs, reopen other runtime, read/write/reopen, compare
      IDs/records and integrity; simulate unclean release, verify denial until safe recovery. Never open
      shared mutable WAL concurrently; no journal-mode change or raw DB manipulation of personal stores.
      **Pass:** V28 supported store compatibility and exact commands recorded, no new host dependencies,
      unresolved store risks block real mount. See [shared profile P4–P5](../plans/SHARED_PI_PROFILE_AND_HANDOFF.md).
