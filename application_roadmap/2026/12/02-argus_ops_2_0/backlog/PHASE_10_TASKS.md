# Phase 10 — Discord retirement and release

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_10_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Preserve the database and historical source attributes. Only start cutover after 09.5. Use backups
and deliberate operator release action for the production migration.

- [ ] **10.1 — Prepare cutover and backup.** `docs/deployment.md`, `docs/runbook.md`,
      `application_roadmap/.../progress/artifacts/phase-10/`: keep 1.x stopped per X7. Drain pilot
      dispatch. Back up the current pilot database/media/config and separately verify owner
      profile storage while released, verify restore in isolated instance, compare
      historical analytics counts, retain old image/digest and tested rollback preserving shared profile and not re-enabling Discord. Confirm no active or
      uncertain session will be replayed. **Pass:** migration/backup and rollback rehearsed, owner has
      explicit cutover plan. No production deletion/remediation by default.
- [ ] **10.2 — Remove channel adapter/runtime.** `src/discord/`, `src/app.ts`,
      `src/config/index.ts`, `src/core/commands.ts`, notifier registry/ingest and package manifest/lock:
      remove Discord connection/auth/token/config code and `discord.js` dependency via reviewed lock
      change. Keep source enums/legacy read fields and preserved command/history records; update web
      overview/labels to show historical source only. Remove deprecated tests specific to runtime, retain
      legacy DB/auth/redaction regression and add no-gateway-start test. **Pass:** V25 static and runtime
      check no Discord import/config/connection, legacy actual fixture rows readable, no task/API regression.
- [ ] **10.3 — Final deployment/auth cleanup.** `compose.yaml`, `Dockerfile`, `.env.example`,
      `src/config/index.ts` and docs: remove container's legacy Pi engine/default workspace mount in new
      shared-profile worker production mode after parity verified (retain fixture code only as needed), remove Discord
      secrets/config/example/help, disable legacy non-private auth mode, require VPN/TLS/app login and
      enrolled runner. Version package/runner/UI `2.0.0` at release with pinned artifact/lock digest.
      **Pass:** production default is private Compose-only shared-profile mode and fails closed without required security config,
      test fake engine remains possible, no hidden upstream update or Discord fallback. Owner rotates/
      revokes obsolete Discord token outside repo with explicit action.
- [ ] **10.4 — Full release rehearsal and cutover.** Run full Compose and CLI/web handoff verification, final
      SBOM/advisory check, migration/backup/restore, browser and security matrix. On owner-authorized
      cutover stop pilot processes, preserve the current pilot DB/media and verify legacy plus pilot
      totals and media hashes exactly once per X7. Install verified artifacts, enroll Pi worker if needed, configure
      VPN and authenticate, verify health and representative live read-only workflow, compare statistics,
      confirm no Discord/external inference traffic. Roll back to proven artifacts/data backup if necessary, preserve latest profile by default and reconcile new Argus records; no auto-replay or Discord re-enable. **Pass:** F01–20 and V01–36 completed or
      explicitly documented owner-approved residual limitation that does not negate a core requirement.
- [ ] **10.5 — Release docs and handoff.** Update README, AGENTS, all docs in required set, ADRs,
      roadmap index and all relevant phase notes. Write `progress/artifacts/phase-10/RELEASE_REPORT.md`
      with installed versions, source/lock provenance, safe verification summary, data/metrics
      preservation, network boundary, emergency stop/revoke/recovery instructions and unresolved risks.
      Mark completed cards only with evidence. **Pass:** Argus Ops 2.0 fully deployable and operated using
      documented commands, verified private browser Pi experience, bidirectional shared CLI/profile parity and
      historical statistics, Discord removed. Commit release docs without pushing.
