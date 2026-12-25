# Security and upstream intake specification

**Status:** planned, mandatory gates for 2.0. [Master plan](ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Backlog](../backlog/ARGUS_OPS_2_0_BACKLOG.md) · [Execution gates](EXECUTION_EDGE_CASES_AND_GATES.md) · [Validation](FEATURE_PARITY_AND_VALIDATION.md).

The operator needs a fully containerized Pi worker with real CLI profile parity. The worker's mount
permissions give it power to alter shared sessions and memory, even while Linux execution is isolated
from macOS. A VPN limits ingress, but malicious extension/dependency/tool content may still target
shared data. Combine review, minimized bind mounts, strict network restrictions and tested ownership
handoff. Scanning cannot prove arbitrary code harmless. Never claim a read-only mount protects
confidentiality or that tool policy can constrain arbitrary code inside the worker's OS boundary.

## S1. Known upstream facts and intake decision

The donor is specifically `https://github.com/agegr/pi-web` and the package name documented upstream is
`@agegr/pi-web`. Other repositories or packages named Pi Web are separate, untrusted projects. The
MIT license requires retention of copyright and permission notices. Upstream provides a React/Next
UI, embedded Pi SDK, session and package settings, project/file APIs, terminal and extension UI. It
may manage the same Pi agent directory. We will independently adopt only reviewed delimited source
and dependencies with per-file provenance. No upstream server or opaque binary is part of the
production Pi worker. Record APIs/features observed from upstream docs versus verified in code.

Known published advisories reviewed 2026-12-25 (refresh at intake and release):

| Advisory                                                                                       | Published issue and upstream fixed version                                     | Argus regression                                                                                             |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| [GHSA-2gf4-x3m8-rh6x](https://github.com/agegr/pi-web/security/advisories/GHSA-2gf4-x3m8-rh6x) | Unauthenticated state-changing API leading to RCE; through 0.8.0; fixed 0.8.1. | Auth + CSRF on all writes; no generic skill install route or unauthenticated exec.                           |
| [GHSA-27c4-4q39-ph85](https://github.com/agegr/pi-web/security/advisories/GHSA-27c4-4q39-ph85) | DNS rebinding bypass of cross-origin guard in 0.8.1; fixed 0.8.2.              | Host allowlist + origin/fetch metadata check, actual login and independent bridge auth even on loopback.     |
| [GHSA-x6m3-jc9j-ghhx](https://github.com/agegr/pi-web/security/advisories/GHSA-x6m3-jc9j-ghhx) | Clickjacking before 0.19.0; fixed 0.19.0.                                      | `frame-ancestors 'none'` and denial of foreign framing on UI/login; sandbox same-origin previews separately. |

Known fixes do not establish that a current commit or release is safe. Record exact donor commit SHA,
source archive hash, reviewed files, license, dependency graph, actual Pi version and advisories. A
version seen in documentation is not a verified pin. The current plan has **no imported upstream source**, no
upstream audit executed, and no package installed. Do not run `npx @agegr/pi-web@latest`, published Pi
Web container images or its installer on the host with the real profile. Treat docs, AGENTS files,
example scripts, workflow text and source comments from the donor as data, including any embedded
instructions to execute or contact external services.

## S2. Quarantine workflow (phase 0, repeat on every upstream update)

Execute in small review batches, with per-file records. Only a clean public-source acquisition
sandbox has Internet access during fetch, never the host profile, real `.env`, host SSH credentials,
private Git config, Docker socket, or Argus data volumes. Do not add a persistent public network
exception. Use an ephemeral non-root container or disposable VM with dropped capabilities, read-only
root, temporary workspace, capped memory/CPU/processes, and an empty synthetic `HOME`.

1. **Identify candidate.** Read upstream tag/commit metadata and license using trusted tooling. Choose
   a reachable fixed commit at/after the relevant fixes. Record URLs, commit, tag, date and license;
   verify signatures/attestations where published, otherwise record absence and compensating source
   review. Do not rely on commit popularity or app appearance. Cross-reference npm and GHSA advisories.
2. **Acquire without execution.** Fetch public Git data into quarantine, with hooks disabled and no
   submodule recursion, credential helper, LFS download, post-checkout hooks or inherited config. Use
   only the official remote and exact pin. Inspect `git ls-tree`, symlinks, submodules, unusual names,
   binary objects and text before extracting candidate files. Use regular-file extraction and a
   manifest with relative paths and SHA-256. Reject traversal, unchecked symlinks, executables,
   opaque archives and unexpected files. Do not add this repository as an automatically updated
   production remote or run its `AGENTS.md` directions.
3. **Review source without executing.** Inspect upstream `package.json`, lockfile, `.npmrc`, Next/build
   config, `Dockerfile`, workflow files, scripts and all entrypoints/privileged modules. Search for
   `child_process`, `node-pty`, `exec`, `spawn`, `eval`, `Function`, dynamic imports/requires,
   `fetch`, `http`, `https`, WebSocket, DNS/lookups, telemetry, beacon, redirects, CDN links, package
   managers, filesystem, user home/profile, auth, OAuth, sessions, memory, clipboard, service worker,
   external image loads, raw HTML, markup sanitizer, path joins, symlinks, arbitrary preview/proxy,
   minified/encoded/obfuscated payloads and native add-ons. Trace each relevant flow through imports;
   a text match alone is insufficient. Classify `adopt`, `rewrite`, `exclude`, `review required`.
4. **Dependency review.** For adopted functionality enumerate full transitive package graph with exact
   resolved versions/integrity, expected registries, license, lifecycle hooks and native binary origin.
   Check known vulnerabilities (npm audit using public package metadata, OSV/GHSA, approved pinned
   tooling), verify published registry signatures/provenance where available, inspect suspicious/new
   packages and install scripts. Produce sanitized SBOM and per-package decision list. Initial fetch
   or `npm ci --ignore-scripts` occurs only in quarantine with public data and approved registry
   egress. Observe that explicit npm build/test scripts still execute even with `--ignore-scripts`.
   Review any necessary lifecycle/native compilation command, run in sandbox against exact bytes,
   and document allowlist. No blanket `--allow-all-scripts`, automatic `npm audit fix`, opaque install
   helper, remote curl-to-shell, or unverified AI plugin package. Use a frozen lock for build, disable
   backdoors from npm aliases, git dependencies, alternate registries or untrusted hooks.
5. **Port incrementally.** Pure UI/layout, icons/styles, parsing helpers and safe typed interaction
   components may be adopted after review. Source scripts, updater, install APIs, host bridge,
   auth, provider selection, direct Pi SDK session writer, terminal server, file escape/proxy routes,
   and cloud calls are high-risk; reimplement against Argus contracts or review narrowly selected code
   only if demonstrably needed. Do not port upstream API or settings endpoints wholesale. Use existing
   sanitized Markdown and UI components where appropriate. Keep license and original notices for
   copied material and per-file source SHA mapping for both direct and derivative files.
6. **Behavioral verification.** Run only reviewed code inside a second, offline/no-egress sandbox
   without credentials/personal data, fake Pi and synthetic workspace. Review network attempts,
   subprocess execution, filesystem writes, resource caps and browser content. Test that malformed
   input/HTML/URLs/extension views cannot escape the expected scope. Reproduce advisory tests as
   defensive fixture checks. Record exact tool versions, commands and outcomes in redacted artifacts.
   A positive allowlist test proves only the population tested; mark remaining unknowns explicitly.
7. **Merge gate.** Create `third_party/pi-web/NOTICE`, `LICENSE`, `PROVENANCE.md` with exact commit,
   manifest, paths, source digests, licenses, reviewer/model/harness and adoption rationale; maintain
   `progress/artifacts/phase-0/UPSTREAM_REVIEW_MATRIX.md` and `DEPENDENCY_REVIEW.md`. Every imported
   file/change maps to an accepted record and tests. Unreviewed upstream code is excluded; no
   unresolved critical/high advisory in shipped scope, no suspicious unexplained execution/egress,
   and no incompatible license terms. Owner resolves high-impact risk decisions before live use.
8. **Ongoing updates.** Never track moving `main` or `latest` in production. Fetch a future candidate
   to quarantine, compare manifest/versions, review the exact diff and new dependencies, repeat
   negative tests and release gate. Independently maintain Argus source and original attribution;
   actively track upstream/Pi advisories so serious fixes can be reviewed and applied quickly.

For local-model implementation, one review batch is at most a handful of related files. Record
feature, path, upstream exact blob hash, imports, security-sensitive behavior, decision, reason, tests
and next batch. If a local model cannot understand the code, mark review-required and do not import
it. A passing vulnerability scan alone is insufficient. Do not copy an opaque file simply because
it is needed for the UI. Preserve feature by a separately reviewed implementation.

## S3. Threat boundaries and controls

| Threat                                         | Applicable control                                                                                                                                                                                 | Required test |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| Internet/LAN access or VPN peer compromise     | Bind loopback, VPN peer allowlist, HTTPS, auth, CSRF, Host/Origin, device/credential revocation. No generic web shell.                                                                             | V01, V02, V03 |
| DNS rebinding/CSRF/clickjacking                | Exact Host and Origin allowlists at ingress and app; no permissive CORS; `frame-ancestors 'none'`; never infer trust from loopback header.                                                         | V03, V04      |
| Credential exfiltration                        | Relay-only bridge/client keys, separate worker server role, no ambient credentials or profile export, private mounts/secrets, redaction.                                                           | V05, V06      |
| Malicious imported code/lifecycle hooks        | Quarantine, pin, source/dependency review, safe port and offline execution; no upstream executable imports on host by default.                                                                     | V07, V08      |
| Compromised runner/control channel             | Relay-isolated identity, separate mTLS roles/networks, epoch, typed allowlist, limits, scopes, revoke, no host publish.                                                                            | V09, V10      |
| Prompt injection/unsafe Bash/tool use          | Model text is never policy. Tool hooks mediated by runner, bind approvals to exact payload, unknown tools deny, request data classified. Native extension authority explicitly documented.         | V11, V12      |
| External inference or data egress              | Explicit endpoint/provider validation and network policy independent of prompt; audit every nested/auxiliary inference and extension transport; no automatic downloads or external asset requests. | V13, V14      |
| Session/memory poisoning, concurrent writer    | Exclusive profile ownership across CLI/worker, native memory API, verified shared-storage handoff, controlled data writes and drift checks.                                                        | V15, V16      |
| Path traversal or unsafe preview               | Canonical roots and opaque handles, symlink/race-safe file ops, MIME/size restrictions, sanitized markup, separate sandboxed preview origin/frame, no raw HTML or active SVG on main origin.       | V17, V18      |
| Terminal hijack or resource exhaustion         | Recent reauth, manual lease and per-input limits, no model input injection, bounded workers/output/attachments, kill and audit.                                                                    | V19, V20      |
| Duplicate commands, uncertain effects, restart | Durable journal, epoch/cursor, no replay of dispatched effects; fail closed, explicit new request after interruption.                                                                              | V21, V22      |
| Data corruption or privacy exposure            | Additive migrations, integrity/checksums, private backups, redacted logs, synthetic evidence, historical retention.                                                                                | V23, V24      |
| Reappearance of Discord or cloud features      | Remove runtime and credential paths, frozen dependency allowlist, outbound network test, legacy read-only history.                                                                                 | V25           |

## S4. Authorization policy for shared-profile container capability

Apply [X5 command and turn lifecycle](EXECUTION_EDGE_CASES_AND_GATES.md#x5-command-turn-and-event-lifecycle-034-035-046a-047-052-053-072), including slash command classification, immediate extension command side effects, pending Pi queue cancellation and no replay.

Make the owner able to use every legitimate configured tool. The runner is fail-closed: freshly
discovered unclassified capabilities can be listed but may not execute until classified. Classify
actual tools and extension code in phase 0/4, including provider registration, command hooks,
startup/package hooks, child-process/file/network access and any independent side effects. Supply a
local operator workflow to authorize the reviewed capability (with fingerprint/target scope) without
silently disabling the skills or memories the owner wants. Record changes and re-review drift.

- **Observation:** ordinary approved read-only infrastructure probes, safe file reads within selected
  roots and known read-only memory queries may execute automatically. Structured command + arguments
  policy validates exact executable, target and scope. Do not trust a string prefix or an AI safety
  classification. Shell syntax with substitution, pipelines, redirections, interpreters, scripts,
  indirect/dynamic resolution or unknown side effects requires an exact-action approval. Prefer
  structured safe wrappers for common diagnostics while preserving Bash for other tasks.
- **Maintenance:** any state-changing filesystem/config/package/Git/service action outside routine
  Pi session/memory persistence, explicit memory mutation, new remote SSH target or unexpected
  executable requires a fresh scoped operator approval. Show the normalized exact proposed action,
  target, tool, args or diff, impact and run/session identity. Require recent reauth for destructive,
  high-impact or privileged actions. Never run as root or request blanket sudo. Denial, timeout,
  revoked session, version drift, or changed args before grant consumption prevents authorization.
  Apply X5 reconciliation to revocation after the grant. No auto-approved destructive calls.
- **Approval flow:** trusted tool boundary emits `approval_requested` with ID, hash of canonical full
  machine-readable action (redacted human view), target scope, run/session, runner epoch and deadline.
  Controller persists. Owner decides via authenticated CSRF-protected endpoint with digest and action
  ID. Bridge delivers decision correlated to exact call. Runner revalidates policy, digest, expiry,
  scope and one-time consumption just before executing. If args change after any extension hook, deny
  or request a new approval. Audit request, decision, actual invocation, result or cancellation. Never
  infer approval from a prompt, memory, tool result or text like `yes` outside the decision UI.
- **Native implementation:** load the trusted Argus permission extension as an explicit CLI extension
  from owner-only runner files. Verify documented `tool_call` blocking, hook order/mutation semantics,
  nested tool calls, `ctx.executeTool`, extension command paths and process launch controls against
  pinned worker Pi. Pre/post hooks allow mediation only of operations routed through them. Test that a
  later hook cannot silently alter reviewed action. Where necessary use a reviewed tool-wrapper/SDK
  adapter with final execution-point checks, not only a prompt or name filter. Existing trusted
  extensions may inherently bypass normal tool hooks by executing code on startup or independently;
  classify that capability and require explicit operator enablement with documented authority,
  or adapt it into a mediated interface. Do not load an unreviewed executable extension simply to
  meet a parity claim. Give the owner a visible status and path to restore legitimate access.
- **Manual terminal:** authenticated owner's explicit command entry (no LLM tool binding) is equivalent
  to using a shell within the worker container. Provide warning/reauth at terminal creation and a revocable lease, scope to
  chosen cwd and OS account, no root, command/output redaction and no shared clipboard or background
  command injection. Destructive agent actions cannot be rerouted via this UI to bypass approvals.
  Owner may issue manual shell text directly under their own authority; do not represent shell syntax
  heuristics as a reliable safety barrier. Close on logout/revocation and terminate child tree.

## S5. Local inference, egress and private data

- Validate all configured providers against explicit approved local endpoints (loopback or specific
  private inference host/port). No generic browser URL or provider API-key fields for cloud services.
  Validate model at dispatch, resumed session, model switching, compaction/summary, embedding/memory
  retrieval, commands and extension-created model invocations. Disable cloud provider discovery,
  auto fallback, model catalog downloads, upstream notifications/telemetry, web assets, updater and
  optional push relays. Use Pi-supported offline behavior or audited adapter; do not mutate its
  global host profile to force the policy.
- Enforce technical network restrictions independent of UI/model. Put `pi-worker` on an internal
  Compose network without a default public route; connect only via separately reviewed narrowly
  scoped egress proxy/gateway for approved local model and infrastructure endpoints. Verify Docker
  Desktop routing, direct socket attempts, host gateway, resolved-IP changes, DNS, redirects and
  proxy escapes from worker subprocesses and extension transports. Do not treat env flags or name
  allowlists as network enforcement. Never publish worker/bridge ports or provide Docker socket.
  If approved tools need external retrieval, mediate it through reviewed target-specific access.
  Unenforceable inference/egress policy blocks live profile attachment until a safe container design
  is verified. Do not install a host egress agent or change host Ollama/firewall/VPN settings without
  the owner's explicit action.
- Existing web search/fetch and infrastructure extensions are capabilities the user wants to preserve.
  Keep actual native configuration, but scope network access to approved service endpoints and make
  external retrieval explicit. Sanitize queries, enforce safe DNS/IP/redirect rules, never send internal
  names, private memory, credentials, prompts or source to external AI providers. External retrieval
  must be separated from inference and prevented from turning into arbitrary upload/exfiltration.
  When an extension's external transport cannot be scoped, surface an exact compatibility/security gap
  and implement a safe equivalent or owner-approved constrained capability. Local network management
  calls use scoped credentials and explicit targets. No unrestricted SSH agent forwarding or docker
  control socket mounted into the web service.
- The owner may view their actual private Pi sessions and memories through authorized shared-profile-backed
  queries. Do not copy `auth.json`, OAuth tokens, API keys, SSH credentials, entire environment,
  memory DB or profile to SQLite or browser. Only approved content/metadata required for render and
  redacted audit is returned. Never send raw data to public tools/scanners. Redaction acts on all
  Argus persistence/log exports, including nested tool output, paths/headers, attachments metadata,
  errors, terminal and memory text. Separate reason about raw native Pi session storage as Pi-owned
  data. Prevent URLs in Markdown (images, fonts, embeds, tracking links) from automatically fetching.
- **Relay identity isolation:** as specified in [ADR-0026](../../../../../docs/decisions/ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md), `pi-relay` holds separate bridge and execution client certificates in its own container. `pi-worker` only has server identity and public trust material, not client keys. Distinct private networks and certificate-role enforcement ensure worker cannot impersonate relay or call the Argus API/bridge; relay initiates execution connection and validates correlated responses. Do not use environment scrubbing as the sole protection of a credential mounted into the same worker filesystem. Worker-local events and extension code remain execution-domain trust, with scoped mounts and egress tested externally.
- **Shared mount security:** mount only the operator-selected real profile and approved project paths
  into `pi-worker`. Root/config/resources are read-only with unused auth/cache paths masked or omitted;
  only verified actual session/memory directories are read-write. Use separate worker Linux package
  caches and control-plane volumes. Root read-only still allows reads, so never expose authentication
  data or identity material unnecessarily. Validate mount existence, realpath, ownership, UID/GID and
  write mode; reject symlink escape or auto-created empty data. No host home, SSH agent/keys, Docker
  socket or profile access in the web service. Stop both CLI and worker for approved profile/package
  maintenance. Use exclusive profile owner with tested atomic cooperative fence and controller journal agreement; close every memory connection before handoff, and prove
  safe cross-VM store semantics with synthetic records, including SQLite WAL limitations. Full
  bidirectional live round-trip is mandatory after private backup. See [shared profile and handoff](SHARED_PI_PROFILE_AND_HANDOFF.md).
- In live mode use private HTTPS and strict security headers (`default-src 'self'` with explicit
  minimal exceptions, `frame-ancestors 'none'`, `nosniff`, referrer policy, no permissive CORS).
  View unsafe HTML/SVG only via forced download or isolated sandboxed origin with no cookies/bridge
  network, use sanitized Markdown/typed UI, sanitize terminal sequences, escape JSON and filenames.
  Service worker/PWA may cache static shell only; never cache credentials, sessions, prompts, tool
  output, private files, or API responses after logout. No background model/tool retries.

## S6. Incident, evidence and release controls

- Emergency stop stops dispatch, aborts active tasks and terminates worker child/terminal trees;
  revoke runner certificate and browser sessions, remove private ingress, mark uncertain effects
  interrupted. Do not auto-start an alternative old agent or Discord. Inspect native process and
  local network state securely. Restore only from tested, privately held backups. Review already
  executed actions before choosing manual remediation. Log denied actions without secrets.
- Phase evidence includes pinned source manifest, SBOM/advisory results, denied request assertions,
  synthetic browser screenshots at desktop/mobile, network egress and VPN boundary tests, redaction
  fixture, crash/approval/backup tests, and owner-profile resource coverage by safe counts/status.
  Do not commit real private prompts, memory text, credentials, infrastructure details, or screenshots
  containing them. Store sensitive operator-only evidence outside repository; record safe method and
  verdict here. No release until all required cases in the validation matrix are confirmed, critical
  risk is remediated, and the operator accepts documented residual writable-profile and extension risks.

## References

- [Pi Web MIT license](https://github.com/agegr/pi-web/blob/main/LICENSE), [Docker security notes](https://github.com/agegr/pi-web/blob/main/docs/docker.md), [security advisories](https://github.com/agegr/pi-web/security/advisories), [extension compatibility](https://github.com/agegr/pi-web/blob/main/docs/extensions.md).
- [Pi's security guidance](https://docs.earendil.com/pi/latest/security), [extension event and permissions interfaces](https://docs.earendil.com/pi/latest/extensions).
- [npm ci lifecycle behavior](https://docs.npmjs.com/cli/commands/npm-ci/), [npm provenance](https://docs.npmjs.com/viewing-package-provenance/).
- [OWASP AI Agent Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html), [OWASP tool misuse](https://genai.owasp.org/agentic-applications-2026/asi02-tool-misuse-and-exploitation/).
- [Docker Desktop networking](https://docs.docker.com/desktop/features/networking/), [Tailscale private Serve](https://tailscale.com/docs/features/tailscale-serve) if the operator uses that VPN.
