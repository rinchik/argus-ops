# Argus Ops 2.0 — master development plan

**Status:** planned, owner-directed architecture. 2026-12-25.

**Goal:** from any authorized device, connect to the owner's VPN, open Argus Ops, and use the same Pi
experience, tools, settings, memory and native operating system capabilities available when sitting at
that Mac. Provide the Pi Web interface and full relevant functionality inside an independently
maintained Argus application. Keep every existing Argus statistic and audit record.

[Start here](../backlog/START_HERE.md) · [Ordered backlog](../backlog/ARGUS_OPS_2_0_BACKLOG.md) ·
[Protocol](ARCHITECTURE_AND_PROTOCOL.md) · [Security](SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature parity and validation](FEATURE_PARITY_AND_VALIDATION.md) ·
[Progress](../progress/phases/README.md)

## 1. Scope and owner decisions

The project owner has authorized the updated architecture rules in
[AGENTS.md](../../../../../AGENTS.md) and the direction in
[ADR-0024](../../../../../docs/decisions/ADR-0024-native-pi-integration-and-reviewed-pi-web.md).

- Use the actual native Pi installation and the operator-selected existing agent directory, including
  personal sessions, current and future memory records, custom tools, skills, extension commands,
  bundled resources, prompt templates, settings and approved projects. Resolve environment,
  dependencies, and local service access as Pi normally does on macOS. A copied profile cannot satisfy
  live parity. Preserve the original data, native branch/history semantics, and normal Pi-owned
  writes. Allow explicit owner-approved mutations such as model/settings/resource changes.
- Import the desired UI and functionality from reviewed `agegr/pi-web` MIT source. Maintain a separate
  Argus codebase, versioning and release cycle. A source donor is untrusted. Approval of a visual
  design or open-source license does not authorize executing its code with the host profile.
- All inference uses the owner's local model services only. Browser and terminal operations can use
  approved infrastructure and existing retrieval tools under explicit network controls. Cloud model
  calls, fallback completions, unsolicited telemetry, public tunnels, external authentication and
  automatic plugin updates are outside the product architecture.
- Retain 1.x database, media, analytics, task state history, metrics, and API compatibility where
  practical. Remove Discord completely at release cutover and retain its historical attribution.
- Build a complete standalone Argus application with tested native host execution, not only a mock
  interface or a thin chat page. All feature groups listed in the parity matrix are release criteria.
  If a host-only or upstream feature is genuinely incompatible, demonstrate the limitation, provide
  an equivalent workflow, and document the owner-approved resolution before closing the row.

## 2. Baseline audit and reuse

The baseline at commit `54bcd70` has the following components. Confirm their current state in phase 0.

| Existing path                                                     | Reuse or change                                                                                                                                                                                                                            |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/api/server.ts`                                               | Fastify endpoints, security hooks, uploads, management APIs. Introduce robust authentication, native session and bridge contracts behind scoped auth. Split route files by domain when touched.                                            |
| `src/app.ts`, `src/ingest/service.ts`                             | Existing composition and canonical submission path. Route web turns through existing services, then retire Discord wiring.                                                                                                                 |
| `src/pi/{client,engine,protocol,framing,events}.ts`               | Reuse LF-only framing, event extraction and test patterns. Extract host/client-independent contract and extend for persisted session lifecycle. Container Pi remains a migration fallback until parity is proven.                          |
| `src/sessions/manager.ts`, `src/tasks/{manager,queue,context}.ts` | Preserve state transitions, queue and recovery. Replace single ephemeral session assumptions with native session binding and lock. Native Pi session is context authority, so disable duplicate 1.x context injection for native sessions. |
| `src/db/{store,migrations,connection}.ts`                         | Current migrations v1/v2, WAL, FTS, redaction, single writer. Add migrations in order, never rewrite historical rows destructively.                                                                                                        |
| `src/metrics/registry.ts`, overview/analytics/audit routes        | Retain existing counters, token fields, durations, tool breakdown, source attribution, execution timeline. Add native run and security events.                                                                                             |
| `src/media/store.ts`, attachments endpoints                       | Preserve attachment metadata/content addressing and enforce native transfer and preview security.                                                                                                                                          |
| `web/src/`                                                        | Current React/Vite UI, dashboard, Chat and test tooling. Keep charts and operations views, replace chat/workspace experience with reviewed Pi Web components adapted to Argus APIs. Use one canonical router and theme.                    |
| `compose.yaml`, `Dockerfile`, `.env.example`                      | Keep control-plane build/test/container lifecycle. Remove real secrets from test service env at implementation, omit host workspace from control plane after runner cutover, add private bridge port and authenticated VPN ingress.        |
| `src/discord/`, `test/discord.test.ts`                            | Legacy only, delete runtime after parity and data migration checks. Preserve historical source values in schema and read DTOs.                                                                                                             |

The baseline Pi client uses a long-lived container `pi --mode rpc --no-session --no-approve`, inherits
its parent environment, and shares Argus's data volume. In 2.0 the native runner is its own trust
boundary, uses persisted Pi sessions and a minimal environment, and neither inherits the Argus API
secret nor receives direct SQLite access.

Known host capabilities were documented in [the 1.x runbook](../../../../../docs/runbook.md), including
Library, LifeIndex, web search, pi-memory/scratchpad, repo-map and MLX-related workflows. That inventory
is historical and incomplete. Phase 0 must discover the actual installation without dumping its secret
or private content. Phase 9 verifies **all** discovered resources against native Pi, including memory.

## 3. Target layout and principal design

```mermaid
flowchart LR
    Operator[VPN browser] -->|TLS + login| Ingress[VPN-only HTTPS ingress]
    subgraph Mac[Mac owner host]
      subgraph Compose[Docker Compose]
        Ingress --> Web[Argus UI / Fastify API]
        Web --> Domain[Task, session, approval services]
        Domain --> DB[(Existing SQLite + media)]
        Domain --> Bridge[Private bridge listener]
      end
      Runner[Reviewed native Argus runner] -->|outbound local mTLS| Bridge
      Runner --> Pi[Installed Pi runtime]
      Pi --> Profile[(Real host Pi profile and memory)]
      Pi --> Models[Approved local model services]
      Pi --> Host[Native Mac and infrastructure tools]
    end
```

The same origin serves the imported chat workspace and Argus's management views. Only the Fastify
control plane commits Argus history and task state. Pi retains its native session files and memory.
The native runner initiates the connection to a separate loopback-published bridge endpoint. The
browser has no runner endpoint or native path access. The approved version of Pi's native RPC mode
is preferred for routine execution because it uses the real installed CLI. Use a narrowly reviewed
host-side adapter based on the installed Pi SDK if a verified feature needs richer integration.
Audit any such adapter before using the real profile. The target transport, schemas, failure handling,
permissions, and resource ownership are specified in [Architecture and protocol](ARCHITECTURE_AND_PROTOCOL.md).

### Interface

The main experience is Pi Web's conversation/workspace interaction: session/project sidebar,
search and history, streaming conversation, composition, attachments, model and thinking controls,
commands/skills, reviewable tools and terminal/file panels, plus Argus management navigation. Preserve
Argus's Overview, Tasks, Executions, Audit, Analytics and Resources using the same theme and shell.
Desktop and mobile browsing are first-class. Add no fake live status, tool evidence or statistics.
Detailed components and validation cases live in the [parity matrix](FEATURE_PARITY_AND_VALIDATION.md).

### Security

Use the [security and upstream intake plan](SECURITY_AND_UPSTREAM_INTAKE.md) for all imported source
and runtime changes. The real Pi profile stays on the native side. Installed native Pi extensions
run with the owner's macOS account and can affect data that account can access. Native access is a
purposefully authorized privileged capability, not an OS sandbox. External model output, tool output
and memories are untrusted content and may never make authorization decisions. Verify enforcement of
local inference and outbound data controls, including plugin-specific transports, before live parity.

## 4. Delivery sequence

The following phases are sequential, with end-to-end checkpoints. Individual task cards have file
targets, dependencies, tests and small local-model-friendly completion criteria. The test gateway
accepts synthetic fixture data only through phase 8.

| Phase                                                  | Outcome                                                                                                                                                                               | Close only after                                                                                                                                                                                                               |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **0 — Baseline and quarantine**                        | Capture verified repo baseline, native resource metadata, upstream pinned source provenance, risk review and accepted import inventory.                                               | No upstream execution on the host, no real secrets/records in evidence, reviewed candidate files and dependencies, no unresolved high/critical security issue in adopted scope.                                                |
| **1 — Independent frontend foundation**                | Audit and port Pi Web shell, design/tokens, reusable conversation/side panels; replace privileged client adapters with Argus contracts.                                               | Existing Argus routes work, desktop and mobile synthetic UI checkpoints, imported files traceable and no direct upstream privileged API.                                                                                       |
| **2 — Private authenticated control plane**            | VPN-ingress contract, login/session, CSRF/Host/Origin checks, authorized API/streams, isolated test config and improved secret handling.                                              | Cross-origin/rebinding/replay/expiry tests and dev deployment denies unauthenticated writes and streams.                                                                                                                       |
| **3 — Native runner and typed bridge**                 | Shared contracts, independent host runner, mTLS loopback bridge, health/version, explicit enrollment/revoke/stop, fake Pi and native throwaway smoke.                                 | The bridge is private and rejects unknown peers/commands; credentials never reach fake Pi or UI; no duplicate effect across disconnect.                                                                                        |
| **4 — Native Pi execution and safety gates**           | Actual host Pi CLI or reviewed SDK adapter, persistent session commands, provider/egress policy, tool approval mediation, safe subprocess lifetime.                                   | Synthetic profile proves local-only execution, permission gates, exact approvals, abort/crash, non-overlapping session ownership.                                                                                              |
| **5 — Live sessions, chat, resources and memory**      | Browser session browse/resume/fork, streaming reply/reconnect, model/commands/skills and resource inventory, extension dialog bridge, memory via native APIs/tools.                   | Test profile passes representative resource/session/history and memory scenarios, no duplicate injection or stale response; real profile still unconnected.                                                                    |
| **6 — Complete Pi Web parity**                         | Native project/file/worktree features, attachments/artifacts, safe render/preview, terminal, explicit settings/resource changes, extension UI and mobile keyboard/PWA behaviors.      | Every UI and native capability has a demonstrable route and acceptance case, or a recorded equivalent/handoff.                                                                                                                 |
| **7 — Durable Argus history and operational features** | Additive schema and stable mappings, deduplicated usage/stream events, existing dashboard parity, approvals, infrastructure inventory/read probes and operator maintenance workflows. | Upgrade fixture preserves all previous rows/media/statistics; new turns and actions are visible; real infrastructure writes never run in tests.                                                                                |
| **8 — Security and resilience qualification**          | Supply-chain final scan, negative and adversarial scenarios, browser evidence, process/network isolation testing, backup/restore and release candidate.                               | Full qualification matrix green using synthetic profiles; no unresolved blocking risk and owner-approved live validation scope.                                                                                                |
| **9 — Native profile parity and VPN pilot**            | Controlled attachment of the actual host profile, read/resume/extension/memory verification, non-destructive diagnostics on the owner's Mac, local and remote-device VPN tests.       | All discovered host resources accounted for, existing memory queries return real records, native session lifecycle and statistics proven, WAN/LAN boundary verified. Real destructive actions require separate exact approval. |
| **10 — Discord retirement and release**                | Data-safe migration, remove Discord runtime/config/dep/UI, standalone deployment/rollback docs, production cutover, release and post-cutover checks.                                  | Owner can remotely use Pi through Argus, legacy history/analytics preserved, no Discord connection, private ingress only, rollback proven.                                                                                     |

A phase cannot close with a mock, an unverified claim, or an unresolved security gate. Task cards
specify when production access, installations, package updates, configurations or destructive changes
need operator authorization. Routine reviewed work inside the workspace proceeds in order.

## 5. Testing and implementation discipline

- Use `docker compose --profile test run --rm test npm run verify` for the current stack. As the runner
  and browser integration mature, extend the same gate with their independent checks. No real profile,
  production auth, Docker socket or actual model is necessary for regular tests. Native-specific tests
  use a throwaway profile in a separate directory with fake services and synthetic records.
- Use the mock Pi scenario fixture for failure/recovery. Add extra fixtures for model selection,
  extension dialogs, nested tools, native session switching, malformed and oversized frames, attachment
  rejection, duplicate delivery, approval refusal/expiry and crash after a possible side effect.
- One task card per small meaningful commit with the model/harness prefix from AGENTS. Update docs
  and a phase progress note in the same commit. Run focused checks first, then full verification.
  Record actual commands and outcome, not assumed counts. No weakening of lint, auth or tests.
- End each task with the first remaining task ID, one-sentence handoff and blocker if present. The
  local implementation model must use the [start-here protocol](../backlog/START_HERE.md) rather than
  loading the entire roadmap into context. New tasks or research belong in this track only when
  directly required by 2.0 scope.

## 6. Release and rollback

Backup Argus SQLite using its backup API or stopped-container consistent copy including media volume;
verify checksum/count and restoration into a disposable instance. Preserve original image and config
securely, retain the current Compose release, and use additive migrations plus a separately tested
rollback restoration. Never copy, reset, overwrite or bulk-import the owner's Pi memory/profile. If a
required Pi upgrade would migrate native data, obtain explicit authorization and take a private,
restorable backup outside the repo before starting. Stop the old and new execution paths from running
concurrently against the same sessions. Follow phase 10 cutover and rollback tasks. Retire Discord
credentials and remove external egress only after browser pilot acceptance.

## 7. Decisions still to verify with code or operator

- Exact installed Pi executable, version, real agent directory and runtime environment (phase 0).
- Source donor commit/hash and all approved dependencies, actual upstream advisories, and the safe
  component boundaries (phase 0). Pin after evidence; never invent a version/digest.
- Which Pi extension/RPC mechanisms support session locks, custom panels and tool gates in the installed
  version (phases 3–4). A supported alternative is reviewed in a focused ADR if an API is unavailable.
- Host network enforcement mechanism for local inference and existing retrieval tools (phase 4).
  Prove native restrictions with a supported OS/network control. If parity and hard enforcement cannot
  be achieved with the current host, block live use and record exact remediation options.
- Actual VPN product, domain, TLS certificate arrangement, authorized peer(s), native service
  enrollment details, resource roots and deployment schedule (phase 9). Do not guess identities,
  expose public listeners, or broaden access to make deployment succeed.

These are checkpoints where evidence is needed, not open permission to change core scope. Each
resolution updates its ADR, task note and the relevant tests. The owner has already selected the
native-profile direction, local inference, Pi Web-based UX, private deployment and Discord removal.
