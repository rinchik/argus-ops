# Phase 9 — Shared profile parity and VPN pilot

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_9_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read live acceptance in validation P3 and security S3–S6. The reopened Phase 4 runtime integration cards 04.9a–04.9e are blocking prerequisites, including the updated Phase 8 qualification decision. The operator must explicitly choose native
profile, host Pi version and compatible Linux worker image, approved local endpoints, project roots, VPN identity and authorized
live tests. Never guess identifiers or start real-profile mutation without scope. Document safe
metadata, not actual content. Container local inference and egress gate must already be proven.

- [ ] **09.1 — Controlled shared profile attachment.** Confirm host Pi version, compatible pinned Linux
      worker, actual profile/memory/session paths, mount modes, UID/GID and reviewed resource manifest.
      After preflight, apply the owner-approved backup and Argus history procedure in
      [X7](../plans/EXECUTION_EDGE_CASES_AND_GATES.md#x7-cutover-two-backup-domains-and-recovery-071-084-086-101105).
      There is no active production Argus instance to pause on the target Mac.
      Pass V36 single-writer and restored baseline checks before any pilot turn. Pilot starts released.
      Make a private consistent backup with CLI and worker stopped before enabling real RW state; test
      restore safety and synthetic compatibility evidence from 04.9. Attach via long-syntax Compose bind
      mounts, do not copy auth/profile or host dependency caches. No new host runtimes/services.
      **Pass:** V27/V29/V31 actual scoped mount and verified relay-only identity and no undeclared host path, resource inventory accounted for,
      egress enforced, worker has no active ownership before 09.2 starts in CLI. No unreviewed extension executes.
- [ ] **09.2 — Real bidirectional session continuity.** Follow the shared profile P5 sequence. In CLI
      select an inactive/reversible session and use a harmless exchange, close CLI, acquire web, resume
      with same session ID and existing context and perform harmless local chat. Release worker fully,
      reopen in CLI and verify browser turns, add CLI turn, close then reacquire browser, observe new turn
      and existing config/project/branch identity. **Pass:** F02–05, V15/V28/V32 exact bidirectional session
      continuity across restart, no duplicate or concurrent writer, Argus browser turn stats correct.
- [ ] **09.3 — Real resource and memory parity in both directions.** Owner verifies actual existing
      skills/extensions/commands/memory via shared Pi. Check every discovered resource manifest item and
      safe read-only representative invocation; test installed memory extension's existing records
      without committing private details. With owner approval, add harmless memory record in browser,
      release, verify it in CLI and add a harmless CLI record, close then acquire browser and verify
      both records plus existing records and benign setting change; verify configured automatic memory
      hooks run for browser sessions just as CLI sessions. Check supported store integrity.
      **Pass:** F06–09 and V16/V28/V32 actual records/config visible each way, same identity/storage, no
      independent empty store, no host installs, explicit remediation for incompatible extensions.
- [ ] **09.4 — Actual private VPN access and native diagnostics.** Owner chooses VPN/TLS/ACL, configure
      only approved private ingress; verify remote phone/laptop browser, login, model, tool results, stats,
      reconnect and terminal/attachments in authorized harmless scope. Run a worker Linux tool and owner-selected existing approved host/infrastructure service probe, verify WAN/LAN/non-VPN denied and runner/bridge private.
      **Pass:** V02, F12/F17/F18 demonstrated from second device with authorized local inference, no
      credential or external network leak. Never enable a public tunnel. Record safe device/network
      verdicts without actual IPs or credentials in repo.
- [ ] **09.5 — Pilot acceptance and remediation.** Confirm every F01–20 row and V01–24/V26–36 applicable
      to live deployment, except final Discord removal V25. Review resource gaps, browser usability,
      native compatibility, safety approvals and recovery; fix remaining issues in small cards. Owner
      verifies exact requested remote Pi experience and receives risk/rollback controls. **Pass:** real
      memory/skills/extensions/native capabilities and stats retained, VPN-only pilot accepted, phase
      report records actual evidence and final cutover readiness. No automatic production upgrade.
