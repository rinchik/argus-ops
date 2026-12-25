# Phase 8 — Security and resilience qualification

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_8_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read complete validation matrix and security plan. Keep all tests synthetic. Phase closure requires
recorded results for all applicable V/F cases, including any findings and fixes in their own commits.

- [ ] **08.1 — Final source and dependency audit.** Recompute adopted file and lock manifest; inspect
      exact changes since 00.5, pinned tools, signatures where available, SBOM/advisories, package hooks,
      offline synthetic behavior, outbound requests and binary origin. Update third-party notices and
      `progress/artifacts/phase-8/SUPPLY_CHAIN_REPORT.md`. **Pass:** V07/08 and updated advisory tests,
      no unknown executable or unresolved critical/high risk. A scan alone is insufficient.
- [ ] **08.2 — Attack surface suite.** Run and close V01,03–06,09–14,17–20,24,29–35 with negative tests for
      API/cert/auth/CSRF/rebinding/XSS/extension card/terminal/approval/egress. Use synthetic unique fake
      secrets and an adversarial tool/log fixture; inspect output and network capture only within permitted
      local test boundary. Fix findings in focused tasks. **Pass:** no unauthorized effect or data leak,
      documented native same-user residual risk; unresolved blockers prevent live enrollment.
- [ ] **08.3 — Failure, capacity and session tests.** Run V15/16/20–22/26/27/28/32/33/34, synthetic concurrent
      requests, lost ack, reconnect, duplicate commands, runner/crash/cancel, spool capacity, worker child
      termination, measured streaming/pagination targets in validation P3. Add `test/load-recovery.test.ts`
      or native fixtures with bounded workloads. **Pass:** measured targets or explicit accepted measured
      issue, no unsafe retry, no simultaneous native session writer, queue remains consistent.
- [ ] **08.4 — Recovery and release-candidate rehearsal.** In disposable Compose project, backup v1/v2
      SQLite/media, restore, verify row counts/checksums and rollback using previous image. Rehearse native
      runner install/enrollment/revoke/stop/upgrades with throwaway profile, known certificates and no real
      owner files. Verify `git diff --check`, full gate, V23/V26/V27/V28/V36. **Pass:** reproducible install/recovery
      steps, no real data in logs, rollback preserves consistency, uncertain runs interrupted.
- [ ] **08.5 — Qualification report and go/no-go.** Consolidate browser evidence F01–17/F19–20, all V cases
      possible in test environment, provenance, docs, SBOM, residual risks and gaps. Add
      `progress/artifacts/phase-8/RELEASE_CANDIDATE_REPORT.md`. Identify live-only V02, F18, actual resource
      parity and final Discord removal still pending. **Pass:** all synthetic prior gates complete and
      operator knows concrete native data/security scope before phase 9. No production access from this task.

- [ ] **08.6 — Clean Compose delivery and recovery proof.** Follow [X1/X7](../plans/EXECUTION_EDGE_CASES_AND_GATES.md).
      Use sanitized clean checkout/source staging, pinned Linux ARM64 images/locks, independent synthetic
      Compose env/project and private ingress; build/start worker/relay/egress/control, check auth, health,
      approved endpoint and version, no host installs or real mounts. Rehearse key rotation/revocation,
      controller/relay/worker restart, old-image rollback without Discord or shared-profile restore, and
      independent Argus DB/media restore with post-backup reconciliation. **Pass:** V29/V31/V36 exact
      documented repeatable deploy/recovery commands, all synthetic new V cases with evidence; record
      final live-only tasks, no real profile before phase 9. Update go/no-go report from 08.5 before phase closure.
