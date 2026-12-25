# Shared Pi profile and CLI handoff

**Status:** planned under [ADR-0025](../../../../../docs/decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md).
[Master plan](ARGUS_OPS_2_0_MASTER_PLAN.md) · [Protocol](ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](SECURITY_AND_UPSTREAM_INTAKE.md) · [Execution gates](EXECUTION_EDGE_CASES_AND_GATES.md) · [Validation](FEATURE_PARITY_AND_VALIDATION.md).

## P1. Required behavior

The user's existing macOS Pi CLI and Argus's Linux Pi worker are two frontends to **one authoritative
Pi profile**. When the user switches between them, existing and newly created sessions, branches,
context, project identity, memory, skills, extensions, prompt templates and settings remain available.
Argus continues to store its own operational analytics in its existing SQLite volume. Do not duplicate
Pi session/memory state into a replacement profile or depend on exporting/importing records to hand off.
Both contexts read and write the shared Pi stores using supported interfaces, including automatic
memory lifecycle hooks enabled in the existing Pi profile. The browser must show
current native Pi state and reload it when it acquires ownership again. All development, build,
package installation, worker execution and Argus services run inside Compose. The host keeps the
existing Pi CLI, Ollama and Docker Desktop/VPN. No host-side Node/npm, native Argus agent, launchd or
other development service/install is added.

## P2. Bind-mount manifest and compatibility

Before building the live worker, discover the real `PI_CODING_AGENT_DIR` or configured Pi agent root,
host Pi version, actual session store/workdir paths, configured extension sources and dependency/native
binary locations, memory store paths and storage engines, provider config and approved projects.
Inventory effective `--agent-dir`/`--session-dir`/`PI_CODING_AGENT_SESSION_DIR`/`sessionDir` overrides,
settings precedence, user and project `.agents/skills`, project `.pi` resources/trust, `SYSTEM.md`,
`APPEND_SYSTEM.md`, `AGENTS.md` and contextual files. Discover effective resource roots including those
outside the agent directory; do not assume root mount alone supplies all context. Do
not assume `~/.pi/agent` or a particular memory extension/schema; use read-only metadata. Determine
where each package actually obtains configuration and data, including an existing service endpoint
if used. Save a private owner manifest outside Git; record only redacted names/counts and decisions
in the phase evidence.

**Suggested mount policy, subject to the verified manifest:**

| Data/category                                                                   | Worker access                                                                              | Host/worker sharing rule                                                                                                                                                                                             |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actual Pi agent root and safe settings/models/prompts/skills/extension metadata | read-only by default                                                                       | Prefer individually approved resource mounts and synthetic worker HOME with compatible absolute paths; only mount root after checking contained secrets and masks. Detect drift and fail closed.                     |
| Sessions and branch records                                                     | read-write to the actual session directory                                                 | Same relative/absolute location Pi uses on host. No copied JSONL store. Worker writes real Pi-native sessions.                                                                                                       |
| Memory/scratchpad/extension persistent state                                    | read-write only for the actual supported store directory                                   | Same directory including required journal/sidecar files; storage-specific controlled access and integrity gate. Existing backend service may serve both instead of direct DB sharing if extension supports it.       |
| Project roots                                                                   | individually read-only or explicit owner-approved read-write                               | Preserve original absolute cwd where needed for host session lookup. Reject symlink/path escapes; no broad home mount.                                                                                               |
| `node_modules`, npm/git package cache, Linux binaries, build artifacts          | worker-only volumes or pinned image                                                        | Rebuild reviewed dependencies for Linux/ARM64 from compatible pinned descriptors. Never mount host Darwin binary trees or write them via worker. Preserve existing extension source, settings and resource identity. |
| Authentication/credentials                                                      | only required, explicitly scoped read-only secret injection or existing authorized service | Mask or omit unneeded native auth and SSH material, never mount home/SSH agent/socket. No cloud inference. No secrets in browser, controller, Git, images or test.                                                   |
| Argus database/media/relay identities                                           | control-plane private volumes, relay client identity and separate worker spool             | Worker responds to authenticated typed execution channel only; cannot mount Argus SQLite, relay client keys or browser credential store.                                                                             |

The path manifest is explicit and validated, with no auto-created empty bind source. Use Docker
Compose long-syntax bind mounts with `bind.create_host_path: false` if supported; check source and
UID/GID/file sharing privileges and target canonical path at startup. Mount a root read-only plus
separately scoped writable subdirectories where Docker supports nested mounts, or bind just the needed
resource directories. Never expose whole `/Users`, home directory, Docker socket or SSH agent. Verify
that protected read-only paths actually fail write attempts. Read-only mount still permits reads, so
secrets that worker does not need must be absent or separately masked. Root-level memory stores or
extensions requiring arbitrary root writes need an explicit storage-specific solution and approval
before broader write access. Do not restructure the real profile automatically to fit a mount layout.

Example of the **shape** only (actual verified host paths and image names come from enrollment; do
not copy placeholder values into `.env` or ship this as a working Compose file before phase 3):

```yaml
services:
  argus:
    networks: [control, bridge]
    # Existing SQLite and app auth volumes only.
  pi-relay:
    build:
      target: pi-relay
    networks: [bridge, execution]
    # Bridge and execution client credentials only; no profile mount or public listener.
  pi-worker:
    build:
      target: pi-worker
    networks: [execution, scoped-egress]
    # No published ports and no privileged mode.
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    environment:
      PI_CODING_AGENT_DIR: ${ARGUS_PI_CONTAINER_PROFILE_DIR:?verified absolute path required}
    volumes:
      - type: bind
        source: ${ARGUS_PI_HOST_PROFILE_DIR:?verified host profile required}
        target: ${ARGUS_PI_CONTAINER_PROFILE_DIR:?verified absolute path required}
        read_only: true
        bind:
          create_host_path: false
      - type: bind
        source: ${ARGUS_PI_HOST_SESSIONS_DIR:?verified sessions path required}
        target: ${ARGUS_PI_CONTAINER_SESSIONS_DIR:?verified sessions target required}
        bind:
          create_host_path: false
      # Additional reviewed memory/project mounts, protected path masks and separate Linux cache.
networks:
  bridge:
    internal: true
  execution:
    internal: true
  scoped-egress:
    internal: true
  control:
    # Only the authorized VPN/HTTPS ingress is published on host loopback or one VPN interface.
```

The scoped egress gateway must be a separately reviewed service with a restricted destination/proxy
policy and is omitted from that illustrative mount fragment. Validate actual Docker Desktop routing,
DNS and host reachability. Do not assume `internal: true` alone proves all egress is forbidden.

## P3. Cross-platform dependencies and absolute paths

- Pi installed on macOS and Pi running under Linux must agree on session format, extension API,
  settings and memory schemas. Prefer the host version's exact compatible Linux package. Confirm
  version/format compatibility with synthetic profile and session files, including read/write in both
  directions. Do not auto-upgrade host Pi, migrate or downgrade personal state. If change needed,
  require a separate operator-authorized, reversible compatibility plan.
- Pi sessions record absolute cwd. Bind an approved project at the same absolute path inside worker
  wherever needed, or implement verified mapping that preserves file identity and native resume
  semantics. Do not rewrite existing host session JSONL paths or create parallel IDs. Verify a CLI
  session from a host project is visible and resumable from browser, then the reverse.
  [Pi Web Docker documentation](https://github.com/agegr/pi-web/blob/main/docs/docker.md) describes
  absolute-path sensitivity; check actual pinned Pi behavior rather than assuming path remapping.
- Host settings may use `127.0.0.1` for Ollama or other local services. Inside a Linux container that
  refers to the container itself. Preserve the configuration and model IDs on disk; use a verified
  worker-side local service mapping/proxy or scoped runtime adapter to reach the existing approved host
  endpoints (Docker Desktop gateway where applicable). Do not rebind the host service, expose it to
  the Internet or rewrite the CLI's settings. Verify both contexts select the same local model, and
  that local-memory/extension service targets resolve correctly without unauthorized egress.
- A host extension's executable code can be portable while dependencies are not. Resolve compatible
  packages from audited/pinned sources into worker-specific Linux dependency cache; preserve source
  and same actual persistent data directory. If extension registration references macOS-only paths,
  use a scoped worker-side compatibility adapter or config overlay without altering host configuration.
  Review existing extensions and classify every item; do not silently drop resources or memory.
- Mac-specific commands (MLX, `system_profiler`, macOS UI automation, `launchctl`) cannot execute
  directly in Linux. Prefer existing authenticated local service interfaces, or separately authorized
  existing SSH access using narrow scoped credentials. No new host agent, service, package or developer
  dependency. Where no existing compatible transport exists, report exact gap and owner decision.
  Ordinary Bash, Docker-independent project work, Linux tools and LAN/API diagnostics run in worker.

## P4. Ownership model and handoff

This is file sharing, not cross-process synchronization. Pi Web's maintainer documents that using the
same live Pi session concurrently from CLI and web is unsupported. Memory may be shared across
sessions, so even two distinct session files may contend for the same mutable store. Default to one
profile owner across the host and worker, with one web turn active. An exclusively-owned web profile
may remain open while the user is remote.

### Cooperative ownership fence and journal

Use [ADR-0026](../../../../../docs/decisions/ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md).
The only shared coordination artifact is an explicitly owner-chosen dedicated directory outside the
actual Pi profile, mounted to `pi-worker` as scoped RW (not the web or relay). Use a container/host
compatible, tested atomic directory creation or equivalent exclusive primitive. Record owner, random
lease nonce, generation and state in bounded atomic metadata; the absence of a fence is meaningful
only when matched to controller journal and clean prior release evidence. Store controller's monotonic
journal/epoch separately in Argus DB. The fence is authoritative cooperative exclusion and the journal
is admission/audit; both must agree for worker access. A partially created metadata directory, stale
nonce, missing/mismatched journal, uncertain shutdown or unsupported API becomes `uncertain`. Never
break a lock based on timeout, PID or mtime alone. This coordinates only cooperating clients and does
not protect against arbitrary owner CLI starts or compromised native/worker code.

Use a repo-only helper `scripts/pi-handoff.sh` with existing shell, Docker Compose and Pi installed
by owner. It verifies the expected Compose project and profile identity, requests/checks clean release
via approved local admin workflow or requires explicit clean release confirmation, stops worker if
needed, atomically acquires CLI fence, runs known absolute host Pi with explicit profile/session-dir
arguments or exact owner-provided CLI command (structured argv, no `eval`), and preserves exit status.
Use trap/signal forwarding/wait to handle SIGINT/SIGTERM; never mark released from trap until CLI and
all shared-state consumers have cleanly closed. If their state cannot be established, leave uncertain.
It must not start browser worker in parallel on exit; owner reacquires explicitly. No installed shell
alias or host tooling, no API token in script or command line. Manual workflow remains supported by
clean browser release, Compose stop, owner confirmation CLI closed on return and explicit reacquire;
unwrapped CLI cannot be automatically enforced. Validate atomicity and races on the actual Docker
Desktop file-sharing mode; synchronized file-share caches are not presumed to provide lock or DB
semantics. If cross-VM primitive cannot be proven, use stopped-worker manual handoff only with explicit
confirmation or block live integration. See [Docker synchronized shares](https://docs.docker.com/desktop/features/synchronized-file-sharing/).

### Transition sequence

1. Controller journals ownership `released`, `browser`, `cli`, or `uncertain` and a monotonic lease/epoch.
   Each acquire verifies the cooperating fence plus matching journal.
   New deployment/restart defaults to `released` or requires explicit reconciliation of any retained
   ownership. Never auto-acquire after crash or restart just because a lock/PID disappeared.
2. **CLI → browser:** owner exits existing Pi CLI and confirms all profile-dependent CLI/extension
   processes are closed. Worker validates compatible mounts, storage-specific clean state and config
   fingerprints. Owner acquires browser ownership via authenticated action. Worker loads actual CLI
   sessions/memory; if previous owner incomplete, refuse and present recovery steps. No raw profile
   reads before confirmed safe access, especially for stores with live DB connections.
3. **Browser → CLI:** owner presses "Release to CLI" (or vetted Compose handoff). Stop accepting new
   tasks and terminal/file/memory actions. Finish existing turn or request explicit cancel. Close
   Pi/extension/terminal child processes and all memory connections, flush native state, use extension-
   supported clean checkpoint if needed, verify close and persisted records. Only then mark ownership
   released/CLI, invalidate worker lease, and present the existing CLI command. A `docker compose stop
pi-worker` is a safe extra lifecycle barrier for owner-initiated handoff after clean release;
   container must not be auto-started by controller while CLI owns profile.
4. Owner launches installed Pi normally (or via optional repo-owned shell helper), reopens/resumes the
   same Pi session and sees browser-persisted conversation/memory changes. CLI may write new turns and
   memories using its ordinary mechanisms. No host development dependency or forced alias/config change.
   Helper may orchestrate only existing `docker compose` and `pi` commands, explicit confirmations and
   safe release status. If using unwrapped CLI, operator must follow handoff. A container cannot
   reliably detect all host CLI processes or protect against arbitrary uncoordinated CLI starts.
5. **Return to browser:** owner exits CLI and confirms handoff; start worker through Compose if stopped,
   acquire browser lease, reload real shared settings/history/memory. Read native changes on demand so
   no stale cache. Session-specific busy/fork semantics still apply within worker. A fork never grants
   permission to simultaneously open a non-concurrent shared memory store.
6. On interruption/uncertainty, fail closed until owner confirms previous processes stopped and
   supported integrity recovery passes. Never auto-replay interrupted tasks, automatically repair or
   delete memory files, orphan locks, or break open database handles. Require explicit owner action
   for destructive recovery. Display released/browser/CLI/uncertain state in UI.

### SQLite and other memory stores

SQLite WAL requires cooperating processes on the same host with shared memory, and it is not safe to
assume macOS and the Docker Desktop Linux VM satisfy this. Do not allow simultaneous CLI/worker
connections to a shared WAL database, even on different Pi sessions. Test the actual filesystem and
extension with a disposable same-layout fixture: write in CLI, close/checkpoint using supported
extension behavior, open in worker, query, write, close, reopen CLI and verify stable IDs/counts/hash
and `integrity_check` where applicable. Test interrupted worker/unclean prior close, lock conflicts,
atomic rename and working-directory resolution. Never switch journal mode or run raw SQL migrations
against actual owner memory to make the mount work. If sequential bind access cannot be demonstrated
safe, use the extension's existing single authoritative service/API if supported or design a reviewed
containerized shared memory backend that both clients can access using supported config and real
records, with explicit private backup, data-preserving migration and owner approval. Do not create
an independent empty memory or claim parity prematurely. [SQLite WAL documentation](https://sqlite.org/wal.html)

## P5. Verification and release gate

Phase 0 inventories actual host storage and version. Phase 3 builds mount layout with synthetic
paths and validates boundaries; phase 4 proves profile handoff and storage compatibility using a
throwaway fixture and existing Pi CLI, with all new dependencies inside Compose; phase 5 implements
bidirectional session/memory UI; phase 9 explicitly attaches the real profile after backup and tests
both directions live. Capture only safe metadata and owner-confirmed results, never personal records.

Required controlled scenario:

1. Existing host CLI profile contains pre-existing session A, memory record M1 and configuration C.
2. Close CLI; acquire worker through Argus. Browser opens A, uses M1, observes C. Continue session and
   explicitly create a harmless authorized memory record M2 in the same store; also verify configured automatic memory hooks execute in worker sessions.
3. Release browser ownership, close all worker Pi processes, then return to CLI. Reopen A and verify
   browser turns and M2. Confirm actual profile identity, branch and memory IDs are unchanged.
4. CLI adds harmless turn and authorized memory M3; optionally changes a benign setting through Pi's
   supported command. Close CLI, reacquire worker. Browser reflects new turn, M3 and setting.
5. Repeat after worker/controller restart, reject simultaneous ownership/handoff interruption, verify
   original records and store integrity. Argus execution statistics count the browser operations once,
   and legacy Discord/web metrics remain intact. CLI-only history is shown as native history with
   available usage, not fabricated Argus tasks.

Perform steps on synthetic profile first. Real profile tests only in authorized phase 9 following the
private backup and scope checks. If write/format/locking compatibility cannot be proven, keep real
profile unmounted and identify the exact unresolved dependency. Full continuity is a release gate.

## References

- [Docker bind mounts](https://docs.docker.com/engine/storage/bind-mounts/)
- [Docker Desktop networking](https://docs.docker.com/desktop/features/networking/)
- [Pi Web Docker session paths and agent directory](https://github.com/agegr/pi-web/blob/main/docs/docker.md)
- [Pi Web same-session concurrency issue](https://github.com/agegr/pi-web/issues/632)
- [SQLite WAL requirements](https://sqlite.org/wal.html)
