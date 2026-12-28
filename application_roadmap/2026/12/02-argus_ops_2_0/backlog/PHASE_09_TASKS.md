# Phase 9 — Run Argus with the owner's existing Pi profile

[Progress and verification evidence](../progress/phases/PHASE_9_IMPLEMENTATION.md) · [Start here](START_HERE.md) · [Backlog](ARGUS_OPS_2_0_BACKLOG.md)

The native Compose smoke at `a9ec648` passed actual containerized model chat, SSH, login and nested
session continuation. The standard suite passed 523 tests. Previous completed cards and their detailed
specifications are preserved in Git history and the phase note. Do not repeat completed synthetic work
or add another review phase. Finish the actual local application in this session, in small commits.

## Completed implementation

- [x] **09.0a–09.0b — Scoped SSH client and synthetic integrated diagnostics.** Existing accounts and
      approved passwordless identities are supported; no new server accounts are needed.
- [x] **09.0c1–c3 — Native Pi sessions, chat, resources, SSH, authorization and restart.** Synthetic
      Compose workflows verified.
- [x] **09.1a1 — Update Pi and support native session layout.** Reviewed exact Pi 1.12.0 pin in all
      images; recheck the stable release when changing or releasing the runtime.
- [x] **09.1a2 — Native deployment overlay.** Actual Compose native services, v2 application auth,
      separated TLS identities, scoped binds and persistent historical Argus volumes.
- [x] **09.1a3 — Browser models, resources, memory and operator tools.** Worker-authoritative typed
      providers, file/terminal/media functionality and configurable SSH diagnostics.

## Remaining work — do it end to end

- [ ] **09.1a4 — Finish credential isolation.** The native model/SSH network topology passed.
      Deny model file access to credentials via recursive read/grep/find/ls, symlinks,
      relative/alternate paths and profile `auth.json`. The built gate denied literal key aliases
      but allowed parent-directory searches, and the synthetic Pi/worker UID could read mounted
      keys. Use canonical scoped read roots and a credential boundary that actually prevents model
      access. Mask unnecessary cloud credentials. Reuse the existing typed SSH service; preserve
      direct scoped read-only diagnostics and exact-action approval where required.

      The outdated integration fixtures, combined readiness endpoint, UI startup dependency,
      duplicate native session discovery on send and redundant handoff confirmation/restart have
      been removed. Use the browser during actual acceptance; fix concrete issues like creating a
      fresh native session or refreshing session lists after acquire if they arise.

      Run focused checks on the credential fix, the full gate and actual native smoke. Reuse prior
      unchanged evidence. Continue directly to attachment.

- [ ] **09.1b — Attach the actual profile and start the application.** The owner has authorized the
      standard `~/.pi/agent` profile, configured local Ollama, read-only `/Volumes/Projects/workspace`,
      and consistent private backup. Give notice before pausing the owner CLI; only ask the owner to
      close it if it is actually open. Inspect the actual resource paths, memory format and extension
      dependencies privately. Use the existing storage; the synthetic memory JSON file does not exist
      in the actual profile. Resolve linked resources inside the approved workspace. Preserve the
      authoritative profile and its native settings, using a worker-local runtime adaptation where
      necessary. Verify backup integrity and preserve the existing `argus-ops_argus-data` history volume.
      Configure the real ignored native environment, scoped binds, local endpoint and per-service
      credentials. Launch the actual Compose project and fix startup errors as they occur. The owner
      handles their VPN; use the local authenticated app for acceptance. Optional preflight tools are
      for troubleshooting. No separate reviewer sign-off or repeated authorization is needed.
- [ ] **09.2 — Verify actual sessions both directions.** Use an inactive/reversible native session,
      resume its real context through browser chat, release browser Pi, verify the same session and
      turn in CLI, add a harmless CLI turn, close and resume in browser. Preserve one writer, actual
      native IDs, branches/project cwd and Argus statistics. Normal chat should remain direct.
- [ ] **09.3 — Verify actual resources and memory.** Ensure existing skills/extensions, linked
      resources, local commands, existing memory records and normal memory hooks operate in the
      container. Check that a normal authorized memory operation is visible from both CLI and browser.
      Adapt the actual extension storage or dependencies if needed; no independent empty profile.
      Do not invent a readiness flag for installed resources; try the actual authorized operation and
      fix real errors. Record unsupported host-only capabilities accurately.
- [ ] **09.4 — Verify the local browser and infrastructure workflow.** Open the actual local app,
      authenticate, send a model prompt, verify streaming/formatted output, session controls, normal
      tools and preserved stats. Use the existing approved SSH identity/target scope for a harmless
      diagnostic when available. No password prompts or new users should be required. Ordinary
      allowlisted read-only probes run directly; exact approvals remain for state-changing, opaque
      or unexpected actions. Check Argus's app-side bind, authorization and internal-port isolation.
      Do not investigate, configure or require testing the owner's external VPN.
- [ ] **09.5 — Local MVP acceptance.** Leave the real application running and usable. Correct actual
      functional or safety failures found in 09.1–09.4. Record verified outcomes and genuine technical
      limitations. Optional polish and owner-managed remote access do not block local use. Continue to
      [Discord retirement](PHASE_10_TASKS.md) after the local replacement works.

No new host developer dependencies, public ingress, external inference, unreviewed extension
execution, secret exposure or concurrent mutable profile access. Back up before first real shared
write, preserve history, and use the owner's existing permissions. Do not ask for the same approval
again or stop after a synthetic milestone. The only completion condition is a working local app
using the actual Pi profile and a concise handoff with its URL and real verification results.
