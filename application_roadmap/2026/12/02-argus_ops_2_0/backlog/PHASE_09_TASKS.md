# Phase 9 — Shared profile parity and VPN pilot

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_9_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read live acceptance in validation P3 and security S3–S6. The reopened Phase 4 runtime integration cards through 04.9e7c are blocking prerequisites, including the updated Phase 8 qualification decision. The operator must explicitly choose native
profile, host Pi version and compatible Linux worker image, approved local endpoints, project roots, VPN identity and authorized
live tests. Never guess identifiers or start real-profile mutation without scope. Document safe
metadata, not actual content. Container local inference and egress gate must already be proven.

## 09.0 — SSH infrastructure access for the MVP

Owner decision: use the existing Mac SSH identities and server accounts for the first local Argus
launch. Dedicated per-server accounts and keys are a later continuous-improvement task. The goal is
that a browser prompt can ask Pi to SSH into an existing server, investigate logs and report findings
using the familiar CLI workflow. These cards start after 04.9e7c and refreshed Phase 8 qualification;
finish the active Phase 4 work in its existing order. Complete both cards with synthetic credentials
before attaching the real shared profile or selecting actual SSH identities.

- [x] **09.0a — Scoped SSH client and credential configuration.** Install a pinned or image-reviewed
      OpenSSH client in the Linux worker image only. Reuse the structured execution and approval
      pipeline. Define a private, operator-configured SSH target mapping (alias, exact host/address,
      port, existing username, approved identity file reference and trusted host key). Use the
      existing identity as a worker-only, explicitly selected read-only secret file. Validate actual
      realpath, non-root readability, restrictive file mode and ownership. Use a separate credential
      declaration; do not relax the shared-profile manifest's forbidden SSH-directory rule. Permit
      an operator-selected existing identity when usable without interactive authentication; if the
      host relies on a macOS Keychain or agent, identify the specific compatibility gap and implement
      an owner-approved scoped method or record the blocker. Keep host permissions/configuration
      unchanged. Use a minimal worker SSH config with strict host-key checking, batch mode, explicit
      identity and no agent/port/X11 forwarding, arbitrary ProxyCommand or shell interpolation.
      Resolve approved aliases/config metadata without copying the whole host `.ssh` directory,
      forwarding the host agent, provisioning new server accounts, or exposing credentials to Argus,
      browser, relay, model context, image, logs or tests. Deny model file and shell reads of the
      credential location and record the residual authority of reviewed same-user worker extensions.
      Implement target-specific private TCP
      mediation through the reviewed egress boundary; allow only the approved SSH addresses/ports,
      deny arbitrary CONNECT, SOCKS, alternate ports, unexpected targets and network bypass. Preserve
      the separate local-inference contract. **Pass:** synthetic key/config/known-hosts fixtures work
      from the non-root worker, unknown or changed host keys and inaccessible credentials fail closed,
      arbitrary target/port/forwarding and broad credential mounts are denied; no owner key is used.
- [x] **09.0b — Integrated browser SSH diagnostics.** Use a disposable synthetic SSH server, generated
      fixture key and known-hosts entry in an isolated Compose test. From the actual browser/API →
      relay → Pi worker path, ask the local-model fixture to SSH to the approved alias and read a
      synthetic service log or health status. Reuse the normal Pi tool, task, event, redaction and
      analytics pipeline. Structured allowlisted read-only probes can run automatically. Arbitrary
      remote Bash, opaque commands, privilege changes, unexpected targets and modifications require
      exact-action approval before execution. Verify denial leaves a remote marker unchanged; an
      approved harmless marker operation in the disposable server runs exactly once. Verify live
      formatted results, reconnect, timeout/cancel, no credential disclosure and no unauthorized
      egress. **Pass:** F17, V11/V12/V14 demonstrated via actual composed services; record focused
      checks, full verification and redacted evidence. Do not mount or read any real SSH private key
      or connect to real infrastructure in this card. The component smoke passes; integrated
      acceptance is completed by 09.0c2. Resume 09.0c1–c3 before proceeding to 09.1.

## 09.0c — Finish the actual MVP workflow before attaching owner data

Independent review of `630a30b`: the full default gate, real approval fixture and synthetic SSH
component smoke pass. The prior native-pipeline integration fails relay registration. Normal Pi
worker and SSH-only fixture remain separate, so the browser cannot ask Pi to investigate a real
server using this implementation. Finish these slices in one synthetic development handoff; keep
Phase 4 parents and 09.0b open until 09.0c3. Reuse working modules. Focus on the owner's core workflow
and use actual composed service tests (no mocked-only closure).

- [x] **09.0c1 — Authoritative profile and real browser chat.** `prepareRuntimeAgentDir` currently
      copies only `settings.json`/`models.json`; skills, extensions, prompt templates and memory
      state are omitted. Implement a scoped worker-only mechanism that loads the original reviewed
      resources, with Linux dependencies/caches separate and the authoritative session/memory
      stores shared. Temporary runtime config/lock locations may be separate where needed, with
      explicit source mapping, refresh at ownership handoff and no independent memory. Account for
      normal nested Pi session directories. The pilot currently bind-mounts sessions read-write and
      memory into `argus` and uses control-plane FileSessionManager. Remove those mounts (including
      inherited workspace access in native mode); use typed worker discovery/history/resource/
      memory operations via relay, including new/resumed Pi-issued session IDs. Do not use
      controller-side file registry to mutate native session files. Wire primary Chat to actual
      per-session context, local model selection, live cursor-based text/tool progress and Markdown
      code highlighting. Prove in real Compose that the selected synthetic skill and extension
      execute inside Pi, a synthetic shared-memory fixture is read/written by its extension and
      remains authoritative, and two browser turns append to the same native session file. React
      components/fixture JSON panels alone do not demonstrate this. Keep standalone file/terminal/
      media parity explicitly open for 09.5 if unavailable; core Pi tools must work in chat.
- [x] **09.0c2 — Authenticated SSH from the actual Pi chat.** The normal worker runtime has no
      `sshProbe` handler; `WORKER_SSH_ONLY` disables TLS and fingerprint checks and the direct
      unauthenticated fixture call succeeds without approval. The current two probes hard-code
      `/srv/synthetic` paths and the browser/agent has no SSH tool integration. Use a reviewed
      Pi tool or scoped execution adapter in the actual native flow, with mTLS and relay-only
      identity for any separate worker. Remove or isolate the plaintext test-only path so it cannot
      receive real credentials. Use the owner's chosen existing SSH identities/aliases later;
      support configured real diagnostic targets and exact-approved remote commands (e.g.
      service/log inspection through structured, safely quoted arguments). Do not require new
      server accounts. Validate hostname/address/port/username and credential path/config tokens,
      strict trusted host keys, no forwarding, no private key reads by model tools, and target-only
      network mediation. Exact-action grants bind host/port/account/command/run/epoch/expiry and
      are one-use; deny unexpected targets and privilege or state changes without approval.
      Return bounded redacted tool output through Pi chat, audit and task statistics. The existing
      `wrong-port` fixture points at a closed declared port; prove an unapproved listening target
      or port is denied before contact. **Pass:** real browser/API → native Pi with synthetic skill
      → approval if required → authenticated SSH worker → synthetic sshd → model interprets the
      returned log output, with no raw request bypass, stale grant or unknown target. No real key or
      host. Close 09.0b with this evidence.
- [x] **09.0c3 — Final safety and restart checks.** In the synthetic pilot, direct worker access
      to fake-model `/api/pull` is now blocked and inspected CONNECT returns 403; absolute-URI
      forwarding still returned 200 for a null model. Apply the same exact endpoint/port/method/
      path/model schema (including missing/invalid model denial and pinned resolved IP) to both
      request paths and verify no forbidden request reaches the fixture. `scripts/pilot-smoke.sh`
      still inherits the default `HOST_WORKSPACE`; require all bind sources inside the staged
      synthetic directory, no inherited deployment config. Fix the opt-in native-pipeline test's
      relay registration rejection (new epoch contract); relay startup must sync the actual epoch
      after restart. Worker main starts Pi once; after release it never restarts on reacquire; the
      integration test manually calls supervisor.start. Implement/verify real acquire → chat →
      clean close → reacquire → chat in the actual Compose entry points. Align blocking approval
      extension timeout with operator decision deadline (currently 5s client vs 30s server).
      Verify closed child/fence, no concurrent stores, and stale/denied actions fail closed. Run
      the default gate, both opt-in real-Pi integration tests, native pilot and expanded integrated
      SSH pilot with actual services; no mock-only results. Record exact outcomes. Close Phase 4
      parents and 09.0 only when these pass, refresh Phase 8 evidence and progress index, and return
      a handoff before 09.1. No real profile, SSH credential or infrastructure attachment yet.

  **Evidence (2026-12-27):** 09.0c1 `071bb83`, 09.0c2 `137b49d`, 09.0c3 `ccce191`.
  Pilot smoke PASS proves: extension memory round-trip via approval, Pi SSH
  diagnostic, approval-gated /v1/ssh/diagnostics, worker fork, thinking level,
  live Chat events, acquire→chat→release→reacquire→chat. Egress null-model
  bypass closed (`eb01d77`). Preflight/backup tooling `1e76d7a`. Phase 4
  parents closed. 09.1+ remain live-only (owner profile/VPN/real SSH).

## 09.1–09.5 — Local shared-profile pilot

The 09.0 fixture workflows have now been independently exercised. Start 09.1 with the synthetic
launch preparation children below (09.1a1–a4), then perform 09.1b only after operator notice and
controlled attachment authorization. The owner requests the latest stable security-patched Pi
version, with a reviewed exact pin and compatibility check before attaching their existing profile.

- [ ] **09.1 — Controlled shared profile attachment.** Confirm host Pi version, compatible pinned Linux
      worker, actual profile/memory/session paths, mount modes, UID/GID and reviewed resource manifest.
      After preflight, apply the owner-approved backup and Argus history procedure in
      [X7](../plans/EXECUTION_EDGE_CASES_AND_GATES.md#x7-cutover-two-backup-domains-and-recovery-071-084-086-101105).
      There is no active production Argus instance to pause on the target Mac.
      Pass V36 single-writer and restored baseline checks before any pilot turn. Pilot starts released.
      Make a private consistent backup with CLI and worker stopped before enabling real RW state; test
      restore safety and synthetic compatibility evidence from 04.9. Attach via long-syntax Compose bind
      mounts, do not copy auth/profile or host dependency caches. No new host runtimes/services.
      Prepare only the owner-selected existing SSH identity and known-hosts/target scope from 09.0a;
      confirm the resolved identity and exact targets before adding the read-only secret mount. Do not
      print or copy key contents, change host SSH settings or provision new accounts.
      **Pass:** V27/V29/V31 actual scoped mount and verified relay-only identity and no undeclared host path, resource inventory accounted for,
      egress enforced, worker has no active ownership before 09.2 starts in CLI. No unreviewed extension executes.
- [x] **09.1a1 — Update Pi to the current reviewed stable release and qualify real layouts.**
      Owner requires the latest security-patched Pi. At review, npm and the upstream GitHub latest
      release identify `@earendil-works/pi-coding-agent@1.12.0` (tag `v1.12.0`, commit `145f6b3`,
      released 2026-12-25). It fixes a semver version-range denial-of-service issue
      ([GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)); see the
      [release notes](https://github.com/earendil-works/pi/releases/tag/v1.12.0) and
      [npm versions](https://www.npmjs.com/package/@earendil-works/pi-coding-agent?activeTab=versions).
      Host CLI version 1.12.0 was confirmed with an isolated agent directory. Upgrade every
      Dockerfile Pi pin (runtime, worker, dev), central version/preflight checks and documentation;
      record exact package integrity and reviewed transitive dependencies, no floating `latest`,
      auto-update or host installs. The independent host 1.12 synthetic session probe produced a
      nested file under the default `sessions/` directory. Current worker discovery/resume only
      scan top-level JSONL (fork has recursive discovery). Reuse bounded, root-contained recursive
      session discovery and native header lookup for all operations, validate stored cwd against
      the read-only project mounts, and keep no missing-session fallback. Refresh the runtime
      settings/skills/extensions/prompts from the authoritative profile **after each verified
      ownership acquire**, eliminate stale removed resources, and qualify extension dependencies
      before use. Test host 1.12 ↔ Linux 1.12 with a nested disposable native session, same ID/file
      and real extension memory round-trip, with CLI closed before worker access. Keep actual
      owner stores untouched. **Pass:** all Pi runtime pins match the latest reviewed stable
      release, no unreviewed package installs, full gate and real Pi integration tests pass,
      nested existing session and refreshed resources verified through normal service entry points.
- [x] **09.1a2 — Build the actual native deployment configuration and private preflight.**
      The repository currently has only a legacy deployment Compose base and a synthetic pilot
      overlay. Prepare a distinct deployable native configuration/template with no real secret
      values: authenticated Argus control plane, relay-only mTLS, non-root worker, read-only
      selected profile/resources and approved project paths, only verified session/memory state
      writable, separately scoped fence/journal, scoped SSH secret files and exact egress targets.
      The control plane must receive no profile/session/memory/workspace mount. Map the existing
      configured local Ollama service without changing host Ollama/VPN; default to loopback and
      provide the existing private VPN ingress with HTTPS, independent v2 login, Host/Origin and
      CSRF validation. No 0.0.0.0 host publish or worker/relay shell/API port. Test rendered config
      with dummy Mac paths and synthetic certs before any real attachment; validate actual mount
      sources, symlinks, modes, UID/GID, manifest coverage, credential separation and local-model
      scope, without printing private values. The existing pilot script scrubs `HOST_WORKSPACE`
      but the base then defaults to the real workspace; override it with a staged synthetic
      fixture and validate every bind/build source. Backup rehearsal currently mounts the live
      repo; stage it in an isolated source copy and use reviewed existing dependencies. Prepare
      private two-domain backup/restore with verified stopped-owner barrier, restrictive modes,
      integrity manifests, exact replacement/rollback without stale media, and synthetic migrated
      DB/media/profile fixtures. **Pass:** normal native deployment entry points work with synthetic
      inputs, actual config fails closed without the required identities/manifest/TLS/local
      endpoint, backup/restore preserves synthetic contents, no live data touched.
- [x] **09.1a3 — Complete the practical operator chat and SSH configuration.** The actual pilot
      demonstrated Pi SSH health and synthetic memory, but `/v1/native-resources/models` returned
      zero entries (controller does not receive the worker allowlist). Connect the browser model
      selector, resource inventory and memory views to the authoritative typed worker operations;
      no synthetic or independent profile services in a live deployment. Verify one real allowlisted
      model is visible and selectable from the actual composed application. SSH currently uses
      hard-coded `/srv/synthetic/health.txt` and `service.log`, even though the owner needs existing
      infrastructure logs. Support private per-target read-only service/log configuration and
      exact-approved, safely quoted remote diagnostic commands using the existing SSH account/key;
      no new server users. Validate hostname/address and generated SSH config against newline/
      option injection, strict trusted host keys, read-only credential mounts and target-specific
      egress. Check active run and live lease again at the `/ssh` execution point, and ensure model
      file tools cannot open credentials. Redact bounded SSH/API/bridge response bodies before
      persistence (current response_body stores raw returned output). Test real synthetic model
      requesting a configured service/log probe and approved remote command, operator approval
      and denial, returned result visible in browser chat, no unauthorized command or credential
      disclosure. Keep all existing user-facing Pi Web parity tasks active; implement independently
      testable file/terminal/media features while preparing launch; clearly mark any remaining live
      compatibility work for 09.5. **Pass:** actual native deployment fixture with model selection,
      resource/skill use, native session continuation, memory, SSH from chat, approval/cancellation,
      formatted live output and preserved statistics; full gate, both opt-in real Pi integration
      tests, corrected native and SSH pilots, backup rehearsal and config preflight all pass with
      Pi 1.12.0 (or the then-current reviewed stable release). Return a single verification handoff
      before 09.1b; do not stop after each synthetic child.
- [ ] **09.1a4 — Qualify the actual native deployment entry point and close launch blockers.**
      Closed at `2c9e523` (synthetic only). Gateway-only `uplink` network + exact-host SSH CONNECT
      splices, worker SSH ProxyCommand tunnel, worker-local endpoint adaptation, canonicalized
      credential-denying tool gate, missing-session rejection, `ARGUS_WORKSPACE_CONTAINER` cwd
      continuity, first-acquire agent-dir refresh, and an end-to-end `native-smoke.sh` through
      `compose.yaml` + `compose.native.yaml`. Validation: full `verify.sh`, native-smoke, pilot,
      ssh-smoke, backup/rollback rehearsals, check-native-config all PASS. Evidence in
      `progress/phases/PHASE_9_IMPLEMENTATION.md`. Real-profile attachment remains 09.1b.
      Independent review at `c3841f4` verified the Pi 1.12.0 pin, full gate and native integrations.
      `check-native-config.sh` passed but running the actual native worker with disposable inputs
      exited with `worker runtime requires a non-empty client fingerprint allowlist`. The synthetic
      pilot overlay is different from the deployment overlay. Keep a single completion handoff for
      this card; use the real native Compose configuration in an isolated fixture and fix all the
      following observable gaps before declaring the card complete.

      1. **Deployment and identities:** wire the required worker relay-client fingerprint and
         valid bridge enrollment into native configuration; mount only each service's own key and
         necessary public certificates. All three services currently mount the entire certificate
         directory. Validate actual rendered mounts and identity separation, manifest content and
         match to canonical source/target paths, key/UID/GID modes and all required files. Reject
         wildcard publish, unsafe overrides and untrusted environment inputs. Prevent
         `docker/native.env` and other private config from entering any Docker build context.
         Bootstrap v2 login and prove private HTTPS through the actual deployment path using a
         synthetic certificate, including Host/Origin/CSRF and no direct public ingress. Use the
         existing VPN with no host service or network reconfiguration.
      2. **Profile continuity:** the manifest policy requires identical host/container paths, but
         the overlay mounts the profile to `/pi-profile` and workspace to `/workspace`. Use exact
         canonical paths or a reviewed explicit mapping consistent with the policy. Honor the
         validated native session cwd for resume and project context (currently Pi uses the sessions
         directory as cwd), reject missing/mismatched header IDs including symlink direct lookup,
         bound header/history reads, and refresh reviewed resources after the first as well as
         subsequent acquisitions. Runtime copies profile resources before initial ownership today.
         Wire the declared memory provider and resource paths through native configuration; never
         read mutable stores concurrently with CLI ownership or substitute empty independent state.
         Prove nested host-style sessions, project paths and extension memory both directions using
         disposable fixtures. Actual owner extension compatibility remains 09.1b/09.3.
      3. **Local inference and SSH:** the native worker only has internal networks and the gateway
         is attached to its internal network alone; prove restricted reachability to a synthetic
         external local-model/SSH target through the native network topology. Use the existing
         typed SSH execution path and a scoped credential boundary so Pi read/grep/find/bash cannot
         access private keys or execution identities (current gate does not deny `/ssh/keys` or
         `/run/certs`). Do not mount all of the owner's SSH directory or provision server accounts.
         The Pi extension and `/ssh` currently accept only health/log-tail and `/ssh` does not
         actually check the live lease or active run; exact approved commands are exposed via a
         separate HTTP API only. Make configured diagnostics and exact-action approval/result work
         from the browser conversation, revalidate live epoch/run at effect time, and prove stale,
         unapproved and undeclared commands/targets denied. Verify no model/SSH output leaks
         credentials. Use real 1.12.0 with a synthetic model and SSH server only for these tests.
      4. **History and recovery:** native Compose currently creates a new project-scoped data
         volume; the existing `argus-ops_argus-data` volume exists on this Mac. Preserve it or use a
         verified migration including historical rows, statistics and media. Make the private
         two-domain backup/restore procedure executable with stopped CLI/worker/control-plane
         barrier, restrictive modes and verified manifests, and prove replacement removes stale
         files while preserving DB/media/artifacts and synthetic shared profile state. Existing
         backup covers only DB/media and restore merges media into the destination.
      5. **Qualification:** pilot smoke still falls back to the actual host workspace because it
         unsets `HOST_WORKSPACE` without supplying a synthetic replacement. Stage and validate
         every bind/build source. Make the actual `compose.yaml` + `compose.native.yaml` services
         start and exercise authenticated browser/API chat, selectable model, existing session,
         extension memory, SSH from chat, approval and handoff with synthetic inputs. Add assertions
         for the above failures in the actual topology and negative cases. Both opt-in synthetic
         native integrations, full gate, native deployment smoke, SSH smoke and two-domain backup
         rehearsal must pass. Keep all live profile/credential/infrastructure attachment for 09.1b.
         The legacy `pi-live` integration test uses real host Ollama and is not a synthetic fixture;
         do not require it for synthetic closure. Check Docker capacity before build: independent
         pilot restart encountered SQLite `database or disk is full`. Do not prune unrelated Docker
         images, caches or volumes without owner authorization. Report that specific blocker if
         space prevents qualification, while completing independent source changes.

      **Independent checkpoint at `79295a6` — remaining launch acceptance only.** Startup, v2
      authentication, split TLS identities, history volume naming and the standard suite have
      progressed. The native smoke still explicitly skips model chat and SSH. Close this existing
      card by proving the core operator workflow on the actual native topology:

      - A disposable, randomly loopback-published fake model was reachable on the Mac, but a
        container using the native gateway's internal-only network and host-gateway mapping got
        `ENETUNREACH`. A second isolated test with an additional outbound network on the **gateway
        only** passed scoped model requests, denied model-management requests and denied direct
        worker-to-host requests. Apply that verified pattern; keep the Pi worker internal and
        adapt only the approved local model endpoint in the worker runtime settings, leaving the
        Mac CLI configuration intact. The SSH client still connects directly, and the gateway's
        HTTP CONNECT parser does not carry SSH. Use the existing typed SSH-only execution boundary
        or equivalent scoped outbound service for declared targets, with credentials inaccessible
        to Pi's process. Prove both real Pi chat paths against disposable host-reachable endpoints.
      - Actual worker gate probe: literal `/run/certs/worker/worker.key` denied, but
        `/run/./certs/worker/worker.key`, `/ssh/./keys/synthetic` and `/proc/self/environ` allowed.
        Fix the path and credential boundary before attaching secrets. Use canonical allowed
        roots for read/grep/find/ls, deny proc/credential aliases and symlink traversal, isolate
        private key material from model execution, and check active run plus epoch at SSH effect
        time. Test exact approved command from chat and denial without its one-use grant.
      - Default workspace target is still `/workspace`, whereas existing Mac session headers can
        contain `/Volumes/Projects/workspace/...`; the actual cwd validator requires a readable
        path and `switch_session` must preserve the intended project context. Mount selected roots
        at the same canonical host paths consistently with the manifest policy (or implement a
        reviewed reversible mapping). Verify the actual native smoke with a nested host-style
        session, no new session on missing ID, correct cwd, and both stored and new turns. At
        first acquire refresh authoritative settings/extensions after ownership. Retain the
        existing user's session and memory stores; verify actual extension-specific storage at
        09.1b/09.3. For backup, use a private destination, preserve any uncheckpointed SQLite WAL
        state and prove exact recovery including an empty source; do not restore real data yet.
      - Replace the startup-only native smoke acceptance with one authenticated end-to-end chat
        (actual deployment overlay), representative SSH diagnostics and explicit approval/denial,
        selected model and resumed native session, clean release. Include the negative network
        and credential probes above. Run full synthetic gates, then return one handoff. No new
        phase or optional UI feature is needed for this launch checkpoint.

      **Independent checkpoint at `a9ec648` — functional native smoke passed.** Actual Compose
      chat and SSH, loopback endpoint adaptation, session continuation, and direct credential aliases
      now pass. Two remaining acceptance failures require focused fixes before attaching live secrets:

      - The two opt-in integration fixtures still send a fabricated `synthetic-session` ID for
        new turns; the missing-session rejection now correctly rejects them. Update those test
        fixtures to omit the ID for a fresh turn and retain the real-header continuation test.
      - The credential gate permits recursive `grep` of `/run` and `/ssh`, both parents of private
        key mounts, and permits a direct read of `/pi-profile/auth.json`. In the native synthetic
        worker, UID 10002 can read both private keys and recursive grep of those allowed parents
        finds them (only booleans checked, no key contents printed). Pi is spawned under that UID;
        strings and path aliases alone do not isolate secrets. Enforce a canonical, bounded
        allowlist at the safe read/grep/find/ls execution paths with no secret-containing parent
        traversal or symlinks into denied roots. Mask profile credentials that are unnecessary for
        local inference; keep actual SSH keys in the existing typed SSH execution boundary isolated
        from model file access, and test credential denial from real Pi chat using synthetic marker
        secrets (including parent traversal). State exact approvals and reviewed extension trust
        explicitly; model-authored commands require the existing one-use policy. Complete the
        existing native smoke and both opt-in integration tests after this change.

      No other independent MVP feature work is needed. At 09.1b inspect the actual extension and
      memory storage layout privately and make it compatible with the authoritative shared store;
      the synthetic JSON memory fixture must not replace a real Markdown or other extension store.

- [ ] **09.1b — Owner-controlled real attachment.** Execute the live portions of 09.1 only after
      09.1a1–a4 pass independent verification and the owner has notice before the private backup/
      CLI pause. Use the already agreed standard Pi agent dir, existing local Ollama endpoint,
      read-only workspace and owner-selected existing SSH credential/target scope. Verify actual
      store/extension compatibility, ownership and mount modes before permitting writes or real
      diagnostics. Continue 09.2–09.5 with the owner present for the live acceptance checks.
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
      reconnect and terminal/attachments in authorized harmless scope. Run a worker Linux tool and
      use the normal browser chat to ask Pi to SSH to one owner-approved existing server and inspect
      its logs or health using the existing server account and scoped SSH identity from 09.0. Verify
      that no interactive password/key prompt is required, output streams and appears correctly in
      Argus history/statistics, and unauthorized SSH destinations are denied. Verify WAN/LAN/non-VPN
      denied and runner/bridge private. No real state-changing SSH test.
      **Pass:** V02, F12/F17/F18 demonstrated from second device with authorized local inference, no
      credential or external network leak. Never enable a public tunnel. Record safe device/network
      verdicts without actual IPs or credentials in repo.
- [ ] **09.5 — Pilot acceptance and remediation.** Confirm every F01–20 row and V01–24/V26–36 applicable
      to live deployment, except final Discord removal V25. Review resource gaps, browser usability,
      native compatibility, safety approvals and recovery; fix remaining issues in small cards. Owner
      verifies exact requested remote Pi experience and receives risk/rollback controls. **Pass:** real
      memory/skills/extensions/native capabilities and stats retained, VPN-only pilot accepted, phase
      report records actual evidence and final cutover readiness. No automatic production upgrade.
