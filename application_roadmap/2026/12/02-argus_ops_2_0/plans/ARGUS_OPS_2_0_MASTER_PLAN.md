# Argus Ops 2.0 — master development plan

**Status:** planned, owner-directed architecture. 2026-12-25.

**Goal:** open Argus Ops on the owner's Mac and use the same Pi
context, tools, settings, memory and saved sessions as the existing Mac CLI, with browser changes
visible when returning to the CLI and vice versa. All Argus development and execution stay in Docker. Provide the Pi Web interface and full relevant functionality inside an independently
maintained Argus application. Keep every existing Argus statistic and audit record. The owner manages remote access independently;
local application acceptance does not depend on VPN configuration or tests.

[Start here](../backlog/START_HERE.md) · [Ordered backlog](../backlog/ARGUS_OPS_2_0_BACKLOG.md) ·
[Protocol](ARCHITECTURE_AND_PROTOCOL.md) · [Shared Pi profile](SHARED_PI_PROFILE_AND_HANDOFF.md) · [Execution gates](EXECUTION_EDGE_CASES_AND_GATES.md) · [Gap review](PLAN_GAP_REVIEW_2026_12_25.md) · [Security](SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature parity and validation](FEATURE_PARITY_AND_VALIDATION.md) ·
[Progress](../progress/phases/README.md)

## 1. Scope and owner decisions

The project owner has authorized the updated architecture rules in
[AGENTS.md](../../../../../AGENTS.md) and the direction in
[ADR-0025](../../../../../docs/decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md), which
supersedes the native-host-runner portion of ADR-0024. [ADR-0026](../../../../../docs/decisions/ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md) refines credential separation and profile ownership.

- Run a pinned, compatible Linux Pi runtime within a dedicated Compose worker service. Use the
  operator's actual existing agent profile through scoped bind mounts, with shared read-write session
  and memory state and read-only configuration/resources by default. The host CLI and web worker see
  one profile and its native identifiers. Preserve context, skills, commands, packages, project paths,
  settings and memory records in both directions. The worker uses separately built Linux dependencies
  and a private environment. No host development dependencies, native Argus runner or host service.
- Make CLI/web ownership handoff explicit and safe. Drain and close browser processes and memory
  stores before the CLI opens the shared state; reopen the worker only after CLI exit. Never assume
  Pi session or memory locks work across macOS and Docker Desktop's Linux VM. Test real bidirectional
  continuity and store integrity. See [shared profile design](SHARED_PI_PROFILE_AND_HANDOFF.md).
- Import the desired UI and functionality from reviewed `agegr/pi-web` MIT source. Maintain a separate
  Argus codebase, versioning and release cycle. A source donor is untrusted. Approval of a visual
  design or open-source license does not authorize executing its code with the host profile.
- All inference uses the owner's local model services only. Browser and terminal operations can use
  approved infrastructure and existing retrieval tools under explicit network controls. Cloud model
  calls, fallback completions, unsolicited telemetry, public tunnels, external authentication and
  automatic plugin updates are outside the product architecture.
- Retain 1.x database, media, analytics, task state history, metrics, and API compatibility where
  practical. Remove Discord completely at release cutover and retain its historical attribution.
- Build a complete standalone Argus application with tested containerized Pi execution, not only a mock
  interface or a thin chat page. All feature groups listed in the parity matrix are release criteria.
  If a host-only or upstream feature is genuinely incompatible, demonstrate the limitation, provide
  an equivalent workflow, and document the owner-approved resolution before closing the row.

## 2. Baseline audit and reuse

The baseline at commit `54bcd70` has the following components. Confirm their current state in phase 0.

| Existing path                                                     | Reuse or change                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/api/server.ts`                                               | Fastify endpoints, security hooks, uploads, management APIs. Introduce robust authentication, native session and bridge contracts behind scoped auth. Split route files by domain when touched.                                                                                 |
| `src/app.ts`, `src/ingest/service.ts`                             | Existing composition and canonical submission path. Route web turns through existing services, then retire Discord wiring.                                                                                                                                                      |
| `src/pi/{client,engine,protocol,framing,events}.ts`               | Reuse LF-only framing, event extraction and test patterns. Extract host/client-independent contract and extend for persisted session lifecycle. Container Pi remains a migration fallback until parity is proven.                                                               |
| `src/sessions/manager.ts`, `src/tasks/{manager,queue,context}.ts` | Preserve state transitions, queue and recovery. Replace single ephemeral session assumptions with native session binding and lock. Native Pi session is context authority, so disable duplicate 1.x context injection for native sessions.                                      |
| `src/db/{store,migrations,connection}.ts`                         | Current migrations v1/v2, WAL, FTS, redaction, single writer. Add migrations in order, never rewrite historical rows destructively.                                                                                                                                             |
| `src/metrics/registry.ts`, overview/analytics/audit routes        | Retain existing counters, token fields, durations, tool breakdown, source attribution, execution timeline. Add native run and security events.                                                                                                                                  |
| `src/media/store.ts`, attachments endpoints                       | Preserve attachment metadata/content addressing and enforce native transfer and preview security.                                                                                                                                                                               |
| `web/src/`                                                        | Current React/Vite UI, dashboard, Chat and test tooling. Keep charts and operations views, replace chat/workspace experience with reviewed Pi Web components adapted to Argus APIs. Use one canonical router and theme.                                                         |
| `compose.yaml`, `Dockerfile`, `.env.example`                      | Keep control-plane build/test/container lifecycle. Remove real secrets from test/dev service env before the first implementation test, omit host workspace from control plane after runner cutover, add unexposed internal bridge, worker mounts and authenticated VPN ingress. |
| `src/discord/`, `test/discord.test.ts`                            | Legacy only, delete runtime after parity and data migration checks. Preserve historical source values in schema and read DTOs.                                                                                                                                                  |

The baseline Pi client uses a long-lived container `pi --mode rpc --no-session --no-approve`, inherits
its parent environment, and shares Argus's data volume. In 2.0 the Pi worker is its own trust
boundary, uses persisted Pi sessions and a minimal environment, and neither inherits the Argus API
secret nor receives direct SQLite access.

Known host capabilities were documented in [the 1.x runbook](../../../../../docs/runbook.md), including
Library, LifeIndex, web search, pi-memory/scratchpad, repo-map and MLX-related workflows. That inventory
is historical and incomplete. Phase 0 must discover the actual installation without dumping its secret
or private content. Phase 9 verifies **all** discovered resources against the actual shared Pi profile, including memory and CLI/web handoff.

## 3. Target layout and principal design

```mermaid
flowchart LR
    Operator[VPN browser] -->|TLS + login| Ingress[VPN-only HTTPS ingress]
    subgraph Mac[Mac owner host]
      CLI[Existing Pi CLI]
      Profile[(Shared Pi configuration sessions and memory)]
      Models[Approved local model services]
      subgraph Compose[Docker Compose]
        Ingress --> Web[Argus UI / Fastify API]
        Web --> Domain[Task session approval services]
        Domain --> DB[(Existing SQLite + media)]
        Domain --> Bridge[Private internal bridge]
        Relay[Credential-isolated Pi relay] -->|mTLS bridge network| Bridge
        Relay -->|mTLS execution network| Worker[Reviewed Pi worker]
        Worker --> Pi[Pinned compatible Linux Pi]
        Pi --> Egress[Scoped egress gateway]
      end
      CLI <-->|CLI owns profile| Profile
      Pi <-->|scoped bind mounts / web owns profile| Profile
      Egress --> Models
      Egress --> Infra[Approved infrastructure services]
    end
```

The authenticated same-origin web/control plane owns Argus tasks and SQLite. A separate non-root
`pi-worker` container uses the original Pi session and memory data through explicit bind mounts.
A credential-isolated `pi-relay` service initiates an mTLS bridge connection to Argus and an independent
authenticated execution connection to the worker. Relay client keys never enter the worker/Pi filesystem
or environment. The `pi-egress` gateway mediates only approved local and infrastructure operations. No
bridge, relay, worker or gateway port is published to the host. Pi's persisted RPC mode in the pinned Linux image is preferred, with
an audited SDK adapter only if a verified feature requires it. Align versions with the host CLI and
keep private worker dependencies independent. The browser and donor components never receive host
paths/profile credentials. Consult [Architecture and protocol](ARCHITECTURE_AND_PROTOCOL.md) and
[shared profile design](SHARED_PI_PROFILE_AND_HANDOFF.md) for deployment, ownership and storage checks.

### Interface

The main experience is Pi Web's conversation/workspace interaction: session/project sidebar,
search and history, streaming conversation, composition, attachments, model and thinking controls,
commands/skills, reviewable tools and terminal/file panels, plus Argus management navigation. Preserve
Argus's Overview, Tasks, Executions, Audit, Analytics and Resources using the same theme and shell.
Desktop and mobile browsing are first-class. Add no fake live status, tool evidence or statistics.
Detailed components and validation cases live in the [parity matrix](FEATURE_PARITY_AND_VALIDATION.md).

### Security

Use the [security and upstream intake plan](SECURITY_AND_UPSTREAM_INTAKE.md) for all imported source
and runtime changes. Only the reviewed worker mounts approved Pi data and project paths. Extensions
run with the worker's authority, so the writable shared history/memory is a sensitive trust boundary.
Profile configuration and executable resources are read-only except explicitly reviewed maintenance.
Secure the shared data with least-privilege mounts, restricted egress, store-specific handoff and
private backup/restore evidence. macOS-only tools run via existing authorized service interfaces if
compatible; container Bash itself is Linux. No new host runner or dependency is installed.

## 4. Delivery sequence

The following phases are sequential, with end-to-end checkpoints. The first task 00.0 corrects test/dev
secret isolation before any implementation verification. Early 00.2a storage/profile viability is a
blocking gate before UI adoption. Follow the exact edge-case contracts and negative tests in
[Execution edge cases and gates](EXECUTION_EDGE_CASES_AND_GATES.md). Individual task cards have file
targets, dependencies, tests and small local-model-friendly completion criteria. The test gateway
accepts synthetic fixture data only through phase 8.

| Phase                                                  | Outcome                                                                                                                                                                                         | Close only after                                                                                                                                                                                                                      |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0 — Baseline and quarantine**                        | Isolate test/dev first, capture baseline, actual resource metadata, early synthetic CLI/worker storage viability, upstream review and pin.                                                      | Synthetic-only baseline, compatible Pi/storage spike verified, no upstream host execution, reviewed candidate files/dependencies, no unresolved critical/high issue in adopted scope.                                                 |
| **1 — Independent frontend foundation**                | Audit and port Pi Web shell, design/tokens, reusable conversation/side panels; replace privileged client adapters with Argus contracts.                                                         | Existing Argus routes work, desktop and mobile synthetic UI checkpoints, imported files traceable and no direct upstream privileged API.                                                                                              |
| **2 — Private authenticated control plane**            | VPN-ingress contract, login/session, CSRF/Host/Origin checks, authorized API/streams, isolated test config and improved secret handling.                                                        | Cross-origin/rebinding/replay/expiry tests and dev deployment denies unauthenticated writes and streams.                                                                                                                              |
| **3 — Containerized Pi worker and typed bridge**       | Shared contracts, credential-isolated relay, private mTLS bridge and execution network, scope mounts/worker roles, fake Pi tests.                                                               | All internal endpoints reject wrong roles, worker cannot access relay/browser keys, no duplicate effect across disconnect.                                                                                                            |
| **4 — Containerized Pi execution and safety gates**    | Pinned compatible Linux Pi or reviewed SDK adapter, persistent session commands, provider/egress policy, tool approval mediation, safe subprocess lifetime.                                     | Synthetic profile proves local-only execution, permission gates, exact approvals, abort/crash, non-overlapping profile ownership via a verified cooperative fence and safe CLI/web handoff.                                           |
| **5 — Live sessions, chat, resources and memory**      | Browser session browse/resume/fork, streaming reply/reconnect, model/commands/skills and resource inventory, extension dialog bridge, memory via native APIs/tools.                             | Test profile passes representative resource/session/history and memory scenarios, no duplicate injection or stale response; real profile still unmounted.                                                                             |
| **6 — Complete Pi Web parity**                         | Shared project/file/worktree features, attachments/artifacts, safe render/preview, terminal, explicit settings/resource changes, extension UI and mobile keyboard/PWA behaviors.                | Every UI and native capability has a demonstrable route and acceptance case, or a recorded equivalent/handoff.                                                                                                                        |
| **7 — Durable Argus history and operational features** | Additive schema and stable mappings, deduplicated usage/stream events, existing dashboard parity, approvals, infrastructure inventory/read probes and operator maintenance workflows.           | Upgrade fixture preserves all previous rows/media/statistics; new turns and actions are visible; real infrastructure writes never run in tests.                                                                                       |
| **8 — Security and resilience qualification**          | Supply-chain final scan, negative and adversarial scenarios, browser evidence, process/network isolation testing, backup/restore and release candidate.                                         | Full qualification matrix green using synthetic profiles; no unresolved blocking risk and owner-approved live validation scope.                                                                                                       |
| **9 — Shared profile and local application**           | Controlled attachment of the actual host profile, read/resume/extension/memory verification, non-destructive diagnostics on the owner's Mac, bidirectional CLI/browser and local browser tests. | All discovered host resources accounted for, existing memory queries return real records, native session lifecycle, statistics and local application authentication proven. Real destructive actions require separate exact approval. |
| **10 — Discord retirement and release**                | Data-safe migration, remove Discord runtime/config/dep/UI, standalone deployment/rollback docs, local installation and release checks.                                                          | Owner can use their actual Pi through the running local Argus, legacy history/analytics preserved, no Discord connection, private ingress only, rollback proven.                                                                      |

A phase cannot close with a placeholder, unverified claim or unresolved security gate. Synthetic mock
fixtures are valid evidence for intermediate phase criteria; they never substitute for real-profile and
remote-device acceptance in phase 9. Task cards
specify when production access, installations, package updates, configurations or destructive changes
need operator authorization. Routine reviewed work inside the workspace proceeds in order.

## 5. Testing and implementation discipline

- Use the Compose-only synthetic command introduced in 00.0; see [Execution gate X1](EXECUTION_EDGE_CASES_AND_GATES.md#x1-safe-baseline-and-repeatable-compose-workflow-000-001-084-086). Do not run the old test command against real .env during implementation. As the runner
  and browser integration mature, extend the same gate with their independent checks. No real profile,
  production auth, Docker socket or actual model is necessary for regular tests. Worker-specific tests run through Compose against throwaway profile mounts, fake services and synthetic
  records. Existing host CLI is used only for explicitly controlled compatibility/handoff tests, with no
  new host tooling.
- Use the mock Pi scenario fixture for failure/recovery. Add extra fixtures for model selection,
  extension dialogs, nested tools, native session switching, malformed and oversized frames, attachment
  rejection, duplicate delivery, approval refusal/expiry and crash after a possible side effect.
- One task card per small meaningful commit with the model/harness prefix from AGENTS. Update docs
  and a phase progress note in the same commit. Follow the [check and evidence rules](../backlog/ARGUS_OPS_2_0_BACKLOG.md#test-commands).
  Record actual commands and outcome. No weakening of lint, auth or tests.
- End each task with the first remaining task ID, one-sentence handoff and blocker if present. The
  local implementation model must use the [start-here protocol](../backlog/START_HERE.md) rather than
  loading the entire roadmap into context. New tasks or research belong in this track only when
  directly required by 2.0 scope.

## 6. Release and rollback

Before the first live pilot turn, follow [X7](EXECUTION_EDGE_CASES_AND_GATES.md#x7-cutover-two-backup-domains-and-recovery-071-084-086-101105)
for the owner-approved pause of legacy writes and promotion of pilot history through release.
Back up Argus SQLite using its backup API or stopped-container consistent copy including media volume,
verify checksum/count and restoration into a disposable instance. Preserve original image and config
securely, retain the current Compose release, and use additive migrations plus a separately tested
rollback restoration. Never reset, overwrite or bulk-import the owner's Pi memory/profile. A private consistent backup taken
with both owners closed before live attachment is required; temporary synthetic copies are allowed
for storage compatibility testing. If a
required Pi upgrade would migrate native data, obtain explicit authorization and take a private,
restorable backup outside the repo before starting. Stop the old and new execution paths from running
concurrently against the same sessions. Follow phase 10 cutover and rollback tasks. Retire Discord
credentials and remove external egress only after browser pilot acceptance.

## 7. Decisions still to verify with code or operator

- Exact host Pi version, profile/session/memory paths, extension dependencies and compatible Linux worker pin (phase 0).
- Source donor commit/hash and all approved dependencies, actual upstream advisories, and the safe
  component boundaries (phase 0). Pin after evidence; never invent a version/digest.
- Which Pi extension/RPC mechanisms support shared profile ownership, custom panels and tool gates in the
  pinned compatible version (phases 3–4). A supported alternative is reviewed in a focused ADR if an API is unavailable.
- Container network enforcement and compatible existing service endpoints for local inference/retrieval
  (phase 4). Prove restrictions using internal-only Compose networking and narrow reviewed proxies.
  Validate bind-mount and safe memory-store semantics before attaching real records; block live use if
  no compatible sharing mechanism is demonstrated.
- Worker enrollment details and the actual resource paths required for the local installation (phase 9). The owner handles external VPN and TLS ingress independently. Do not guess identities,
  expose public listeners, or broaden access to make deployment succeed.

These are checkpoints where evidence is needed, not open permission to change core scope. Each
resolution updates its ADR, task note and the relevant tests. The owner has already selected the
shared-profile container-only direction, local inference, Pi Web-based UX, private deployment and Discord removal.
