# Phase 8 — Security and resilience qualification

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_8_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Use only the validation rows and security sections relevant to the current card. Keep all tests
synthetic. Each scenario has one lead card here. V36 splits data recovery and deployment.
Cite matching evidence from that build and run any missing cases. Fix findings in focused commits.

- [x] **08.1 — Final source and dependency audit.** Recompute adopted file and lock manifest; inspect
      exact changes since 00.5, pinned tools, signatures where available, SBOM/advisories, package hooks,
      offline synthetic behavior, outbound requests and binary origin. Update third-party notices and
      `progress/artifacts/phase-8/SUPPLY_CHAIN_REPORT.md`. **Pass:** V07–08 and updated advisory tests,
      no unknown executable or unresolved critical/high risk. A scan alone is insufficient.
- [x] **08.2 — Attack surface suite.** Close V01, V03–06, V09–14, V17–19, V24, V30–31 and V35 with negative tests for
      API/cert/auth/CSRF/rebinding/XSS/extension card/terminal/approval/egress. Use synthetic unique fake
      secrets and an adversarial tool/log fixture; inspect output and network capture only within permitted
      local test boundary. Fix findings in focused tasks. **Pass:** no unauthorized effect or data leak,
      documented native same-user residual risk; unresolved blockers prevent live enrollment.
- [x] **08.3 — Failure, capacity and session tests.** Close V15–16, V20–22, V26–28 and V32–34 with synthetic concurrent
      requests, lost ack, reconnect, duplicate commands, runner/crash/cancel, spool capacity, worker child
      termination, measured streaming/pagination targets in validation P3. Add `test/load-recovery.test.ts`
      or native fixtures with bounded workloads. **Pass:** measured targets or explicit accepted measured
      issue, no unsafe retry, no simultaneous native session writer, queue remains consistent.
- [ ] **08.4 — History and rollback rehearsal.** Close V23 and the data recovery portion of V36.
      In a disposable Compose project, follow X7 from stopped legacy v1/v2 SQLite and media through
      pilot restore, new pilot writes, release and old-image rollback. Include a post-backup profile
      write, a pilot task with media and an uncertain dispatch. Verify counts, hashes, audit, no
      second writer, no Discord restart and no replay. **Pass:** recover both histories exactly once
      with the latest Pi state intact, or block. Record reproducible rollback steps.
- [ ] **08.5 — Qualification report.** Consolidate browser evidence F01–17/F19–20, results from
      08.1–08.4, provenance, docs, SBOM, residual risks and gaps. Add
      `progress/artifacts/phase-8/RELEASE_CANDIDATE_REPORT.md`. Identify live-only V02, F18, actual resource
      parity and final Discord removal still pending. **Pass:** earlier results linked once per case,
      08.6 delivery checks clearly pending. No production access or premature go/no-go decision.

- [ ] **08.6 — Clean Compose delivery and go/no-go.** Follow [X1/X7](../plans/EXECUTION_EDGE_CASES_AND_GATES.md).
      Use sanitized clean checkout/source staging, pinned Linux ARM64 images/locks, independent synthetic
      Compose env/project and private ingress; build/start worker/relay/egress/control, check auth, health,
      approved endpoint and version, no host installs or real mounts. Exercise enrollment, upgrade,
      key rotation/revocation and service stop/restart. **Pass:** close V29 and the deployment portion
      of V36. Link V31 from 08.2 and recovery from 08.4. Record the decision once in the 08.5 report
      with all synthetic results, repeatable commands, remaining live checks and operator scope.
