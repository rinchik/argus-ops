# ADR-0025: Compose-only Pi worker with a shared CLI profile and explicit handoff

- Status: **accepted direction, implementation pending** (2026-12-25).
- Decider: project owner.
- [ADR-0026](ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md) refines worker credential isolation and cooperative ownership fence.
- Roadmap: [Argus Ops 2.0](../../application_roadmap/2026/12/02-argus_ops_2_0/plans/ARGUS_OPS_2_0_MASTER_PLAN.md).
- Supersedes the host-runner deployment and no-profile-mount portions of ADR-0024. ADR-0024's reviewed
  Pi Web adoption, local-only inference, existing statistics, VPN-only ingress and Discord retirement
  remain accepted.

## Context

The owner wants all Argus services, development and tests containerized, with no new host dependencies
or native Argus service. The existing host Pi CLI must access the same context, conversation records,
configuration, skills, extensions and memory as the browser, in both directions. The worker runs in
Docker Desktop's Linux VM on macOS. The host's installed Darwin native executable and binary package
artifacts are not generally Linux-compatible. Pi session files use absolute workdir paths, and shared
mutable memory may use SQLite or another storage engine with specific locking requirements.

## Decision

1. Keep the independent Argus control-plane/web container and add a reviewed `pi-worker` service to
   Compose. Build a pinned Linux Pi runtime and its reviewed dependencies entirely into the image or
   worker-only volumes. Match the CLI's compatible Pi schema/version without upgrading the host.
   No launchd/systemd, native runner, host Node/npm, host package installs or host-side dev tooling.
2. Select the actual configured host Pi agent directory explicitly, with host path validation. Bind
   its original data into the worker at the compatible absolute path where required. Use read-only
   configuration/resources by default, writable scoped directories for actual session history and
   memory stores, and container-owned dependency/cache paths. Configure resource paths and selected
   projects with verified path mapping. Never mount the host home, SSH agent/keys, or Docker socket.
   Never mount Pi profile to the web/control-plane service or upstream quarantine. No copied memory or
   session store presented as shared. If a specific extension needs wider profile writes or different
   data architecture, test it and record explicit owner approval and a narrower alternative first.
3. Maintain Pi-native session and memory records as the authoritative data. Browser-created sessions
   and memory changes must be visible to the existing host CLI, and CLI-created changes to Argus,
   without an import/export step. Preserve format and identity; do not overwrite existing records.
   Config and package changes are explicit maintenance operations with the profile released and both
   contexts closed. Never rebuild or overwrite native host extension dependencies.
4. Default to exclusive **profile ownership**, because Pi session files and memory engines may not be
   safe for concurrent use across macOS and the Linux VM. The owner can release browser ownership,
   drain/abort operations and close every Pi/extension process and memory connection; then use the
   existing CLI. After CLI exit, enable browser ownership again. Provide an optional repo-owned shell
   handoff helper that only uses existing Docker Compose and Pi (no installation into host, no default
   alias or profile changes). Persist owner/lease state, prevent worker auto-acquire after restart,
   reject uncertain ownership. A small local model must not assume a container PID scan detects host
   CLI usage. For SQLite WAL specifically, do not allow concurrent host/VM access; validate sequential
   close/checkpoint/reopen with synthetic fixtures and use an extension-supported single-writer
   service if safe shared file operation cannot be proven. Do not change a real store's journal mode
   or copy it between instances casually.
5. Use restricted private Compose network and authenticated versioned bridge (no host publication of
   bridge/worker ports). Enforce local inference and scoped infrastructure access outside model
   instructions. Keep credentials separate, worker non-root/capabilities dropped, profile exposure
   minimal, all upstream code quarantined and reviewed. macOS-only capabilities remain subject to
   compatibility: package replacements in Linux or existing explicitly approved native service/SSH
   integrations are acceptable. No new native Argus broker or host dependency. Report unportable
   capabilities honestly and resolve them or document the owner's deliberate acceptance.

## Consequences

- ADR-0001's Compose-only rule is reaffirmed. ADR-0006/ADR-0016's prior isolated profile/history
  exclusions are revised only for the explicitly scoped 2.0 worker. ADR-0021's container-shell boundary
  remains. ADR-0024's native-host exception is superseded. Existing 1.x behavior and docs remain historical.
- A shared writable data mount deliberately allows the reviewed worker and its enabled extensions to
  affect real Pi records. File permissions, backup/restore checks, explicit handoff, approved updates,
  redaction and egress controls are mandatory before using the owner profile. This is not an assertion
  that bind mounts or all memory stores are inherently safe.
- Linux terminal and Bash cannot directly execute macOS-only binaries or access host processes. Use
  existing authenticated infrastructure interfaces when appropriate; validate compatibility rather
  than claiming identical OS behavior. No host development install is needed.
- Acceptance requires a verified **CLI → browser → CLI → browser** session and memory round-trip on
  the real profile with ownership handoff, while preserving all historical Argus records and statistics.
  The existing CLI must reopen or resume the persisted session to see changes; concurrent in-memory
  views of the same open session are outside scope unless verified safe.

## References

- [Docker bind mounts](https://docs.docker.com/engine/storage/bind-mounts/)
- [Pi Web Docker session path and agent-directory guidance](https://github.com/agegr/pi-web/blob/main/docs/docker.md)
- [Pi Web maintainer on same-session concurrent access](https://github.com/agegr/pi-web/issues/632)
- [SQLite WAL requirements](https://sqlite.org/wal.html)
