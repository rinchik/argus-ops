# Phase 4 — Native Pi execution and safety gates

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_4_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture E–F, security S4–S5, Pi official RPC/extension docs. Use reviewed actual binary only
with synthetic temporary profile, explicit local fake model endpoint. No owner profile before phase 9.

- [ ] **04.1 — Installed Pi adapter.** `native/runner/src/pi-process.ts`, existing `src/pi/framing.ts`
      and `events.ts` reuse/extract: verify actual binary/version with throwaway profile; spawn documented
      persisted RPC, structured argv, explicit cwd/profile and minimal env, LF framing, bounded stderr,
      readiness and signals. Test native package process fixture including U+2028/U+2029 and partial lines.
      **Pass:** synthetic Pi `get_state`/version, no --no-session in native mode, old `test/pi-client.test.ts`
      and framing tests pass; fake secrets not leaked. Record Pi compatibility ADR and actual commands.
- [ ] **04.2 — Session registry and ownership.** `native/runner/src/session-registry.ts`,
      `src/sessions/manager.ts`: use verified native stable session IDs and real session files, structured
      list/new/resume/fork, native lock or compatible explicit lock/CLI handoff. Start one active turn.
      Add native session tests and `backend test/session-manager.test.ts`. **Pass:** V15 simultaneous same
      native session rejected or explicitly forked, idle exit preserves history, no mtime-only lock claim.
      Document exact fallback if installed Pi lacks cross-process ownership.
- [ ] **04.3 — Local provider policy.** `native/runner/src/egress-policy.ts`, `policy.ts`,
      `src/config/index.ts`, shared schemas: enumerate allowed local endpoints/models and input modality,
      validate saved-session providers and all model/auxiliary requests. Test fake local success and cloud,
      fallback, redirect, external discovery/embedding/title/summary rejection. **Pass:** V13 model policy
      test, no secret output, exact endpoints configurable; no global Ollama/config changes.
- [ ] **04.4 — Technical egress enforcement.** Document reviewed native host-supported enforcement
      option, prove restrictions for process tree with fake services: direct socket, proxies, DNS,
      redirects, external retrieval endpoint rules, extension provider bypass. Implement scoped adapter/
      policy and an acceptance test harness; no production firewall changes. **Pass:** V13/V14 evidence
      for tested native restriction, actual mechanism and setup documented; if no enforceable path, block
      phase 9 and record operator decision instead of weakening the global local-inference rule.
- [ ] **04.5 — Approval policy and persistence.** `src/db/migrations.ts`, `src/db/store.ts`,
      `src/tasks/approvals.ts`, `src/api/routes/approvals.ts`, shared protocol: additive approval fields,
      pending/decide/consume with exact canonical action digest, epoch/run scope, expiry, one-use,
      reauth/audit, controller auth route. Unit/API tests `test/approvals.test.ts` and redaction fixtures.
      **Pass:** V11–12 forged/expired/modified/reused decisions denied; historical approvals remain readable.
- [ ] **04.6 — Native Pi execution-point gate.** `native/runner/src/pi-extension/`, `policy.ts`,
      `pi-process.ts`: verify installed tool-call interception and hook order, nested tools, custom
      commands and argument mutation. Implement exact approval/deny, reviewed safe read commands, unknown
      tool classification; state-changing effects wait. Fixture has destructive marker action, nested and
      altered args. Classify existing extension capability categories without loading real profile. **Pass:**
      V11/12/16 gates block fake destructive effect, approved action exactly once, denial/timeout/cancel
      safe. No bypass for terminal or extension command. Residual native code trust recorded; unknown
      mechanism blocked, no claim of OS sandboxing.
- [ ] **04.7 — Lifecycle and abort recovery.** `src/pi/native-engine.ts`, `src/tasks/manager.ts`,
      runner process supervisor: prevent old `agent_settled` satisfying new turn, ack/disconnect/timeouts,
      abort/kill bounded child process tree, pending approvals, single-session lease release. Tests
      `backend test/task-manager.test.ts`, `test/runner-recovery.test.ts`, native failure fixture.
      **Pass:** V21/22/26 crash-after-effect never replayed, queued work preserved, canceled task cannot
      later settle incorrectly. Synthetic native RPC local model smoke only; phase 4 ADR/security gate.
