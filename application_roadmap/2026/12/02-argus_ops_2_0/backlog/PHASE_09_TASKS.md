# Phase 9 — Native profile parity and VPN pilot

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_9_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read live acceptance in validation P3 and security S3–S6. The operator must explicitly choose native
profile, installed Pi version, approved local endpoints, project roots, VPN identity and authorized
live tests. Never guess identifiers or start real-profile mutation without scope. Document safe
metadata, not actual content. Native local inference and egress gate must already be proven.

- [ ] **09.1 — Controlled enrollment and compatibility audit.** Confirm exact actual Pi binary,
      profile, fingerprint/version and resource manifest with owner. Use reviewed runner installation/
      enrollment; compare actual skills, packages, extensions, contexts, models and authorized projects to
      fixture coverage. Check supported native runtime flags/tool gate and memory compatibility without
      copying auth/profile. Back up privately before any owner-approved native upgrade/migration. **Pass:**
      all resources accounted for, owner confirms selected real profile, runner connected with scoped
      identity and egress enforcement, unsupported resource gets an open remediation task, no private
      profile committed. No unreviewed extension executes.
- [ ] **09.2 — Real session continuity.** Use owner-selected inactive native session or explicitly
      approved reversible test session, list/read real prior history from browser, resume safely and
      perform harmless local chat. Confirm native CLI can later open resulting session, no concurrent
      writer, same active local model and thinking/compaction state. Test remote abort/reconnect on
      harmless turn. **Pass:** F02–05 real native session and context continuity, Argus task metric correct,
      no unauthorized model or copied session data. Evidence safe summary only.
- [ ] **09.3 — Real resource and memory parity.** Owner uses actual native skills/extensions,
      commands and existing memory through Argus. Verify every discovered resource by metadata/status and
      representative safe read-only invocation per category, specifically actual pi-memory/scratchpad or
      installed equivalent, Library/LifeIndex/retrieval, repo-map, native-only workflows where present.
      Existing personal record retrieval is owner-verified without committing its contents. Optional
      harmless memory write only with owner approval, verify same native store via CLI after browser
      action. For each gap add fix card and retest, no silent exclusions. **Pass:** F06–09 actual existing
      records accessible and current resource coverage complete; operator disabled items documented, no
      unknown unreviewed executable or unapproved external inference. Provide full capability manifest
      in safe local evidence only.
- [ ] **09.4 — Actual private VPN access and native diagnostics.** Owner chooses VPN/TLS/ACL, configure
      only approved private ingress; verify remote phone/laptop browser, login, model, tool results, stats,
      reconnect and terminal/attachments in authorized harmless scope. Run read-only macOS tool and
      operator-selected internal service probe, verify WAN/LAN/non-VPN denied and runner/bridge private.
      **Pass:** V02, F12/F17/F18 demonstrated from second device with authorized local inference, no
      credential or external network leak. Never enable a public tunnel. Record safe device/network
      verdicts without actual IPs or credentials in repo.
- [ ] **09.5 — Pilot acceptance and remediation.** Confirm every F01–18 row and V01–24/V26 applicable
      to live deployment, except final Discord removal V25. Review resource gaps, browser usability,
      native compatibility, safety approvals and recovery; fix remaining issues in small cards. Owner
      verifies exact requested remote Pi experience and receives risk/rollback controls. **Pass:** real
      memory/skills/extensions/native capabilities and stats retained, VPN-only pilot accepted, phase
      report records actual evidence and final cutover readiness. No automatic production upgrade.
