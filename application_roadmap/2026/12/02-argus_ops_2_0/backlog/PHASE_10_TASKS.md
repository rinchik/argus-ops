# Phase 10 — Discord retirement and usable release

[Phase 9 local launch](PHASE_09_TASKS.md) · [Progress note](../progress/phases/PHASE_10_IMPLEMENTATION.md) · [Backlog](ARGUS_OPS_2_0_BACKLOG.md)

Once the local app works with the actual Pi profile, finish Discord retirement in the same installation.
This is a single-owner Mac, with no separate production cutover. Existing verified backups and test
evidence from the real attachment remain valid for unchanged inputs. Do not repeat a maintenance window
or ask for another approval to perform the authorized removal of legacy application code.

- [ ] **10.1 — Preserve data.** Keep existing Argus database, historical Discord records, media and
      statistics. Ensure the verified private backup covers the current state before any migration;
      refresh it only if the data changed and the existing backup is insufficient. Retain rollback
      instructions and no automatic interrupted-task replay.
- [ ] **10.2 — Retire Discord.** Remove its runtime adapter, token/config, connection and dependency,
      plus active Discord UI surfaces. Preserve legacy source/read fields and historical records.
      Keep the local native chat, tasks, metrics and approval behavior intact. Test that the adapter
      cannot start and that legacy statistics/history remain readable.
- [ ] **10.3 — Finish native deployment.** Remove obsolete legacy startup paths/config where the
      accepted replacement provides the behavior. Retain test fixtures and approved compatibility
      code. Keep exact reviewed dependency pins, application authentication, local inference, scoped
      mounts and no public ingress. Remote access and any external credential revocation remain
      owner-managed and are not requirements to start using the local app.
- [ ] **10.4 — Verify and run.** Run the full Compose gate on the final runtime changes and focused
      native tests for changed behavior. Start the real local installation in its existing project,
      verify login, representative Pi chat, sessions, memory/resources and preserved statistics.
      Use the current accepted Phase 9 results for unchanged functionality. Fix actual failures.
- [ ] **10.5 — Handoff.** Update the README, deployment/runbook and relevant architecture/configuration
      docs with the actual local URL, normal startup/shutdown and CLI/browser handoff, backup/rollback
      instructions, installed versions, and concrete limitations. Record commits and verification
      evidence in the phase note. Keep the application running and do not push.
