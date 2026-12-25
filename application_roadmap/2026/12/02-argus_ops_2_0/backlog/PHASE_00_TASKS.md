# Phase 0 — Baseline and quarantine

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_0_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read master plan §2 and security S1–S2. Artifacts go to `progress/artifacts/phase-0/` with safe
metadata only. No host execution of quarantined code, no real Pi content copied into repository.

- [ ] **00.1 — Record current baseline.** Run `git status --short`, `git rev-parse HEAD`, Compose
      verify, read `src/app.ts`, `src/pi/engine.ts`, `src/tasks/manager.ts`, `src/db/migrations.ts`,
      `src/api/server.ts`, `web/src/App.tsx`, `compose.yaml`. Record current component/route/schema/test
      coverage and old workspace mount/secret inheritance. With synthetic fixtures take basic desktop and
      mobile browser evidence of current Argus chat/analytics and save baseline metrics counts. Write
      `BASELINE_INVENTORY.md` and phase note. **Pass:** actual baseline hash, commands/counts and gaps
      recorded, no changes to runtime or secrets; verify passes or baseline blocker precisely recorded.
- [ ] **00.2 — Inventory native Pi metadata, read-only.** Use trusted `command -v pi`, `pi --version`
      if appropriate, explicit owner-selected profile location and documentation to identify actual
      binary/version, candidate profile layout, configured local providers, custom resources and extension
      integration requirements, actual session/memory store paths and storage engines, Darwin-only dependencies,
      UID/GID, absolute project cwd mapping and expected Linux-compatible Pi version. Inventory metadata without printing auth values, memory/session contents,
      or private identifiers into logs; do not start real profile extensions for planning. Save safe
      counts/category/status plus a private operator-only manifest outside repo if needed. Write
      `NATIVE_CAPABILITY_INVENTORY.md` with gap/readiness and projected compatibility. **Pass:** actual
      profile selection method and inventory coverage are grounded, and personal data is absent from
      committed evidence. Mark unverified executable capabilities for phase 4/9.
- [ ] **00.3 — Acquire exact Pi Web source in quarantine.** Follow security S2 steps 1–2. Resolve
      official repository, exact commit/tag and license, check published advisories, record acquisition
      fingerprint, signatures where available and file tree before extraction. Inspect executable/symlink/
      binary/submodule cases. Use ephemeral non-root public-source-only sandbox, no sensitive mounts or
      env. Create `UPSTREAM_CANDIDATE.md` containing commit/archive SHA, verified license, commands and
      advisory evidence. **Pass:** source is pinned and inert; no untrusted code executed or imported.
- [ ] **00.4 — Review candidate file batches.** Follow S2 steps 3,5. Start manifest, package/build and
      privileged endpoints; then separate UI features into small review batches. Trace imports and classify
      `adopt`, `rewrite`, `exclude`, `review required`. Record path, blob hash, risk, decision and planned
      Argus target in `UPSTREAM_REVIEW_MATRIX.md`. Expand feature matrix with any actual Pi Web functions
      the initial spec missed. **Pass:** all proposed imported files mapped, all privileged paths classified,
      no unclear item imported. Split this task into one commit per reviewed batch if needed.
- [ ] **00.5 — Lock and dependency qualification.** Review exact transitive deps and lifecycle scripts
      for adopted functionality; scan public advisories and provenance, licenses, npm integrity; run only
      reviewed scripts/offline synthetic sandbox execution as described in S2. Write `DEPENDENCY_REVIEW.md`,
      safe SBOM/manifest and allowed-script rationale. Validate V07–08 with adversarial fixture or proof.
      **Pass:** no unresolved blocking security/license issue for adopted subset, no real profile exposure,
      allowed dependencies and update procedure documented. Unknown remains excluded until resolved.
- [ ] **00.6 — Finalize intake ADR and implementation handoff.** Add accepted precise donor/port ADR,
      `third_party/pi-web/LICENSE`, `NOTICE`, `PROVENANCE.md` only for reviewed chosen code, and update
      feature matrix/backlog if actual upstream or Pi version changes task details. Record reviewed dependency
      decision and exact target file mapping. **Pass:** release-relevant coverage, provenance and review gate
      established; no upstream server/installer is deployed. Phase 0 note lists next card 01.1.

**Phase 0 exit:** baseline and native inventory exist, verified intake record, security S2 and V07–08
review/initial evidence, clear source boundaries. Upstream remains untrusted. Full intake review
continues for any new code or dependency in later cards.
