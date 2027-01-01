# Argus Ops chat reliability recovery

**Active · [one Glimmer assignment](../backlog/START_HERE.md) after `88866ed`.** Fix Generate title and Full history first, then close the remaining R.1–R.27 gaps. See the [deployed UI review](../progress/phases/PHASE_R_TITLE_HISTORY_REVIEW.md) and [prior implementation](../progress/phases/PHASE_R_RECHECK_FIXES.md). Keep loopback port 18090 on this machine and the Compose default of 8090.

## Automatic local title selection

**Planned behavior.** Generate title is a one-click action on the current saved chat. Default to Auto. Retain a valid deliberately configured owner override and allow returning to Auto. A stale preference should fall back to Auto with a clear indication. Never force a first-use model picker, install a model or change the shared profile.

1. **Find eligible models.** Start with the server and worker's endpoint-filtered profile catalog. Match installed local text completion models by endpoint, provider and exact ID. Preserve slash and colon IDs. Accept an unambiguous Ollama implicit `:latest` only when the requested ID lacks a tag and no exact match exists. Keep the configured identity for dispatch. Exclude remote, embedding-only, disabled and incompatible candidates. Do not assume a profile availability flag alone proves installation.
2. **Use inexpensive metadata.** Reuse cached local inventory when available. Ollama `/api/tags` supplies installed model sizes, capabilities and digests. `/api/ps` can supply residency when accessible. Native Compose currently permits `/v1/chat/completions` through the model gateway. Do not assume a successful host GET works from the worker. Use the existing scoped path or narrowly support these read-only metadata requests for the configured local provider. Keep metadata optional, bounded and cached. No per-click discovery sweep or separate readiness check.
3. **Optimize for a useful title quickly.** Rank compatible candidates by expected elapsed time to a valid short title, accounting for cold load, generation speed, invalid responses and possible eviction of the active chat model. At first use prefer a small instruction-capable text model with low generation overhead. Use model bytes and supported reasoning settings when parameter counts are missing. Prefer a warm model when its predicted total cost is lower. Break ties deterministically by exact identity. Reuse numeric observations from actual title requests, keyed by provider, model revision and warm/cold state where known. Refresh on catalog or digest changes. Avoid extra inference for ranking. No benchmark loop, model race, prewarming or forced unloading during normal use.
4. **Bound the work.** Use a small, relevant excerpt from the selected branch's visible user and assistant text. Exclude thinking, credentials, tool payloads, sibling turns and attachments. Keep output concise, plain text and in the conversation's language. Cap generation and use minimal supported effort. Validate before saving. On definite model unavailability or invalid output, try at most one eligible alternative. Reconcile ambiguous outcomes before any retry. With no usable local option, preserve the old title and explain why. Never switch the active chat model to name a session.
5. **Prove the ranking.** Test missing sizes, empty residency, duplicate IDs across providers, implicit tags, removed models, invalid output and model revision changes. Compare bounded cold and warm synthetic title examples on plausible candidates during controlled acceptance. Check topic accuracy, language, latency to saved title, request count and the following chat turn. Verify a changed catalog can change the winner. Record numeric results without private excerpts. Do not hardcode this machine's current smallest model.

The [toolbar and history criteria](../backlog/START_HERE.md) define the owner-visible workflow. The evidence below predates the current assignment.

## Earlier review · first-save reload fixed in the worker

The last API run took **98.4 s → 52.2 s → 2.0 s** with `muse-glimmer-1.5:30b-nvfp4` and low thinking. There is a reproducible worker defect on turn two. Its contribution to deployed latency still needs measurement.

In `worker/src/pi-rpc.ts`, `submitTurn` samples `activeSessionUnsaved` before sending the first prompt. Pi creates the JSONL during that turn. Settlement clears the run but leaves the flag set. On the next submit the file exists, yet the same-session shortcut requires a cleared flag. `switchToSession` has the same condition. The existing fake-Pi reuse test misses the first file appearing.

A temporary isolated Compose test used pinned Pi 1.12.0, a synthetic HTTP provider and a test extension inserting a session-start timestamp into the system prompt. Both arms used a fresh session and three turns. Only the control refreshed active state once before turn two.

| Observation                                    | Current worker | Control |
| ---------------------------------------------- | -------------- | ------- |
| Extra `switch_session` calls by turn           | 0, 1, 0        | 0, 0, 0 |
| System prompt identical on turns one and two   | No             | Yes     |
| System prompt identical on turns two and three | Yes            | Yes     |

The installed memory extension refreshes its snapshot on session start and includes a timestamp in snapshot mode. A needless reload can therefore change the prefix. The test used a stand-in and measured no real Ollama timing. A permanent test should use a deterministic marker outside the extension's reloadable module state. Preserve legitimate memory updates.

The handoff lists 6,091 input and 3,377 cache-read tokens on turn two. Verify counter semantics per provider request before estimating prefill. Subtracting cache reads again could double-count the discount. Browser timing and the deployed automatic compaction threshold remain open. See the [checklist](../backlog/START_HERE.md) for acceptance.

## Historical review · baseline `4737da2`

Two temporary observations ran through the isolated Compose verification wrapper with fake Pi, synthetic files and a stub SSH operation. No real remote command was issued. These checks observed the current defects. Commit regression tests for the corrected behavior during implementation.

1. **A state read can switch the shared Pi process.** Requesting `get_state` and `get_session_stats` for saved sessions A → B → A sent three `switch_session` commands from a fresh fixture. `web/src/pi-web/argus-api.ts:fetchAgentState` issues both calls. `worker/src/pi-rpc.ts:sessionCommand` invokes `switchToSession` for each. The existing dedup test stays on one session. Measure actual cache and browser impact separately.
2. **The SSH path requests a second grant for one action.** One simulated tool call through the real worker gate and SSH handlers emitted two approval requests. Only the first was granted. The stub recorded zero executions. The pre-tool hook spends the grant, then the SSH handler independently evaluates the same action after `approval_required`. Inspect `worker/src/pi-extension/{argus-tool-gate,argus-ssh,gate}.ts`, `worker/src/pi-rpc.ts`, `worker/src/ssh/execution.ts` and `worker/src/grant-store.ts`. The separate HTTP and browser paths still need end-to-end verification.

### Outstanding evidence at that baseline

- The reported first two turns took 88 and 81 seconds. A memory write was followed by a 95-second turn. Short warm turns generally took 1–2 seconds. The 13,113-token peak did not reach 32,768. Budget configuration and a fake summary response cannot demonstrate successful automatic compaction or post-summary recall.
- Check the 300-second manual compact waits against the default 60-second command lifetime in `src/pi/native-engine.ts` and the serial dispatch loop in `relay/src/runtime.ts`. Verify cancellation can reach the worker while a summary is pending. These timing risks need reproduction.
- The handoff reports results for both Dell aliases on a singular request. Verify exactly which machines were contacted. A working static mapping alone does not demonstrate host configuration refresh.
- Chromium and Firefox were not used for this release. The pinned Playwright image is in the local Docker cache. Use the existing containerized browser approach.

## Historical findings · baseline `b2b2122`

## Long-chat investigation

- One five-task Argus conversation had a final turn lasting 164 seconds. Its counters reported 30,996 input tokens, 510,744 cache reads and 7,011 output tokens. These are sums across assistant rounds. They cannot establish a single request's size, causal latency or a comparable baseline for shorter responses. Separate per-round prefix growth from repeated work. Do not equate shared CLI history with a browser task without correlation.
- The deployed Glimmer catalog declares 262,144 tokens. The active worker has compaction enabled with 49,152 reserved and 16,000 recent tokens retained. Installed Pi 1.12.0 `dist/core/compaction/compaction.js:shouldCompact` uses a threshold above 212,992 tokens for those settings. Verify model-specific overrides, provider capacity and earlier recovery paths. A capacity threshold gives no latency guarantee.
- `src/tasks/manager.ts` already skips SQLite context injection for native prompts. `worker/src/pi-rpc.ts` switches saved sessions on submit. Its display result cap applies after tool execution. Inspect what actually enters Pi context, which extensions refresh, and whether session switching or provider options invalidate cache. Check native `compact` against the worker's default 10s RPC timeout and `src/pi/native-engine.ts:sessionCommand` against its default 15s bridge wait.
- `web/src/pi-web/argus-api.ts:fetchAgentState` hardcodes `isCompacting: false` and `autoCompactionEnabled: true` and omits live context usage. The hook handles compaction events but the native path lacks corresponding forwarding. Its 15s reconciliation can read 100 history entries, `src/api/routes/native-sessions.ts` refreshes discovery on history reads and `worker/src/session-history.ts` reads the whole file before paging. Browser I/O and model input need independent measurements.

## SSH investigation

- Noninteractive Mac SSH uptime succeeded. For all three configured aliases the effective Mac hostname, port and user matched the existing worker declarations. Worker identity and known-hosts files were present. Worker authentication remains unverified because the connection stalled before key exchange.
- The gateway received an SSH greeting directly from the requested server. Through the worker proxy CONNECT returned 200 but no greeting arrived. Both the worker health and command probes timed out. All three SSH endpoints were present in **both** gateway lists. In `egress/src/gateway.ts` the raw SSH branch requires absence from the inspected model CONNECT list. On overlap, the HTTP branch acknowledges CONNECT and waits for an HTTP request. Correct the legacy SSH instructions in `docs/deployment.md`.
- `worker/src/ssh/probe.ts` defaults health and logs to synthetic files. The requested target has no custom health file and has two configured commands, hostname and uptime. `worker/src/ssh/execution.ts` rejects any other command before connecting. `worker/src/pi-rpc.ts` collapses thrown errors to “ssh probe failed” and `worker/src/pi-extension/argus-ssh.ts` labels them denials. This explains why the model could not distinguish a transport failure from a policy decision. Neither a failed probe nor a missing test file proves a host is offline.

## Historical R.16–R.20 investigation at `90b2d19`

The following Pi-hole and token issues were addressed in the [later follow-up](../progress/phases/PHASE_R16_R20_IMPLEMENTATION.md). Do not repeat pilot network cleanup.

## Read-only verification after the handoff

- The Mac and gateway resolved the configured Pi-hole hostname to the same LAN address. A Mac GET of `/api/info/version` completed TLS verification and returned HTTP 401 without credentials. The gateway TCP connection to the same service timed out. The worker's proxied GET ended before CONNECT succeeded. Authentication and query results remain untested.
- Docker had a Compose-owned `argus-ops-pilot-*_model` internal bridge whose subnet contains that same LAN address. It had zero attached endpoints and its project had no running or stopped containers. A conflicting route on the Docker VM is a plausible cause. Only a controlled before/after comparison can establish causality. No networks were changed. Failed ICMP alone cannot diagnose HTTPS.
- `scripts/pilot-smoke.sh` suppresses cleanup failures and `compose.pilot.yaml` leaves model IP allocation to Docker. Check whether teardown left this network behind. The production gateway already has an uplink. The worker's lack of a direct LAN route is intentional.
- `worker/src/pi-rpc.ts` still emits an empty `run.message_end` boundary. `src/pi/native-engine.ts` synthesizes an answer from accumulated text. `src/tasks/manager.ts` assigns the latest usage it sees. Confirm numeric totals over every round and propagate real failures instead of inferring success from any text. The reported approval wait reduction does not establish token savings.
- `src/db/store.ts:completeBridgeCommand` still slices serialized JSON at a larger limit. `scripts/recovery-browser-verify.mjs:sendPrompt` can submit again while input remains. `compose.native.yaml` describes service traffic as HTTP-inspected while `egress/src/gateway.ts` forwards opaque TLS by authority. Verify and correct these mismatches.

## Historical baseline · before R.16 at `63e17ea`

### What the investigation established

- **Tool paths.** `worker/src/runtime.ts` copies reviewed resources into a runtime agent directory. The directory holding the advertised Git skill falls outside the read roots passed to `worker/src/pi-extension/gate.ts`. That gate reports all scope failures as `credential-path`. Git resources are copied only when their target directory is absent. Check stale versions on refresh.
- **Five temporary isolated Vitest checks.** Using only synthetic path strings with the real ToolGate, the runtime skill read was denied, a workspace skill read was allowed, a workspace `.env` read was also allowed, Bash listing required a grant and memory search passed the gate regardless of QMD availability. These findings concern gate decisions only. The checks opened no credential file and establish no actual disclosure. Replace the observations with regression tests for intended behavior.
- **Runtime.** Earlier read-only checks of the deployed worker found the skill, script and three workspace configuration keys present. Bash was on PATH. Python 3 and QMD were absent from PATH. The installed Pi-hole script uses Python, defaults to the current directory's `.env` and supports an explicit configuration file. The memory extension requires QMD even for keyword search. The gateway CONNECT list had no Pi-hole hostname or port 443 entry. Inspect `Dockerfile`, `compose.native.yaml` and `egress/src/gateway.ts`. Credential validity, service reachability and query results remain unverified.
- **Approvals.** `worker/src/pi-extension/argus-tool-gate.ts` gives its fetch 30 seconds. `worker/src/pi-rpc.ts` can spend the same 30 seconds waiting for a grant. `src/pi/native-engine.ts` records an approval for 120 seconds. `src/api/routes/approvals.ts` dispatches grants on approval. Trace denial, cancellation, expiry and the Pi Web display. A timeout race is plausible. The exact cause of the reported Bash error is unconfirmed.
- **Model retries.** The [previous phase note](../progress/phases/PHASE_R_IMPLEMENTATION.md) reports a 900-second Qwen template failure. `src/api/routes/native-resources.ts` advertises one level list. `web/src/pi-web/hooks/useAgentSession.ts` assigns it by bare model ID. The worker forwards message boundaries without the terminal reason or numeric usage and does not forward Pi auto-retry events. Follow `relay/src/projection.ts`, `src/pi/native-engine.ts`, `src/tasks/manager.ts` and the browser adapter. Reproduce before assigning blame to provider, Pi or Argus.
- **Token accounting.** The native task path already skips SQLite history reinjection. Preserve that. The worker's `boundedToolResult` limits forwarded display data after execution. It cannot prove model input was bounded. Measure at the actual inference boundary and distinguish a new model request from an HTTP poll or stream replay. No before/after savings have been measured yet.

## Historical R.11–R.15 plan · baseline `8140494`

See the [prior checklist](../backlog/PI_CLI_PARITY_RECOVERY.md) for the earlier thinking and history defects. R.16–R.20 supersede its execution order.

## What the owner should see

Open a chat, send once and read the conversation in order. When Pi supplies displayable thinking, it wraps over multiple lines above the corresponding answer or tool. It stays readable without a click when the answer arrives, when the next turn starts and when revisiting saved content. A person who chooses to hide it can reveal it again. The same interactions should work on a narrow screen, during a long turn and after reload.

Use the installed Pi CLI as the reference for behavior and the existing Pi Web components for presentation. Source review of installed `@earendil-works/pi-coding-agent` 1.12.0 found the following defaults. Actual profile overrides were not inspected.

- `dist/core/settings-defaults.js` sets `hideThinkingBlock` to false. In `dist/modes/interactive/components/assistant-message.js`, visible thinking is multiline, visually distinct Markdown in content order. Consecutive thinking is grouped, individual groups toggle and hidden groups respect the configured label. Partial content and termination notices can coexist.
- `dist/modes/interactive/interactive-mode.js` uses that renderer during generation, completion and history. `dist/core/keybindings.js` separates thinking visibility (Ctrl+T), tool expansion (Ctrl+O) and model effort. Offer accessible browser equivalents that avoid browser-reserved keys. Verify actual Pi behavior on synthetic data in Compose. Never launch a competing CLI on the owner's profile.

## Reproduced in isolated checks

Five temporary Vitest observations ran via `./scripts/verify.sh` in the staged web package. The first three rendered ChatWindow and MessageView with controlled session state. They checked DOM text, without a real browser layout, live provider or profile. The other two exercised the actual event adapter and history projection with synthetic input. These checks reproduced defects. Glimmer must commit regression tests for the corrected behavior.

| Existing browser setting | Live two-line block | After answer settles | After opening Process details |
| ------------------------ | ------------------- | -------------------- | ----------------------------- |
| Unset                    | First line only     | Neither line         | First line only               |
| Explicitly expanded      | Both lines          | Neither line         | Both lines                    |
| Explicitly collapsed     | First line only     | Neither line         | First line only               |

1. Under `web/src/pi-web/`, `lib/thinking-expansion-preference.ts` treats an absent key as collapsed. `components/MessageView.tsx` and `lib/message-display.ts` produce a clipped first-line preview. Independently, `components/ChatWindow.tsx` splits the final answer and mounts the preceding content inside `ProcessDetailsGroup` with `defaultExpanded={!finalAnswerMessage}`. Even explicitly expanded thinking becomes hidden. Changing one default leaves the other failure intact. The test supplied the full answer in both states, so delivery speed cannot explain this transition.
2. Two assistant rounds in one run reused indices 0 and 1 around a tool. The only `message_end` from `lib/argus-event-source.ts` contained the second thinking block and final text. The earlier thinking and tool call were missing from that snapshot. Check the separate tool events and saved transcript independently. The adapter scopes its block array and start tracking to an entire run.
3. Given Pi-style `arguments` and a message-level tool result ID, `argus-api.ts:historyToSessionData` produced empty input and used the result entry ID for the call. `worker/src/session-history.ts` also omits message-level correlation and termination fields. Reproduce from native JSONL through the UI before choosing the fix.

## Other findings to verify during implementation

- **Delivery timing.** The reported 182 curl frames establish receipt. They cannot identify where batching began or whether anything was painted. Compare model output, `egress/src/gateway.ts`, Pi RPC, `worker/src/pi-rpc.ts`, `relay/src/runtime.ts`, `src/api/routes/native-stream.ts`, browser events and paints. Measure first, intermediate and last observations using counts and elapsed times only. Inspect relay pumping during submit, payload limits and merged cursor advancement across paged durable and expiring transient events. Attribute delay only to an observed boundary.
- **Lifecycle.** Inspect `lib/agent-event-connection.ts` when a warm unpinned connection gains a task. Compare the adapter's terminal events with `hooks/useAgentSession.ts` pending state and `src/pi/native-engine.ts` task output. Check settlement before the periodic poll, run changes, gaps and late frames. Verify model capability lookup when different providers share an ID.
- **History and privacy.** Check active leaf selection, older pages and image-only messages. `fetchSessionEntryThinking` searches a recent page and combines text and thinking for an entry. Resolve precisely the requested block. Trace the `AppShell.tsx` history export through serialization and test exclusion of thinking. Keep displayable Pi content in the private view only. No new reasoning store or raw content in Argus results, audit, logs, telemetry, browser storage, exports or evidence.
- **Acceptance quality.** `scripts/recovery-browser-verify.mjs` can pass with Stop skipped, matches a second token occurrence, and never checks multiline thinking. Page text length and composer readiness can both pass with a broken transcript. Follow R.15 for observable outcomes. Earlier claims of complete parity or provider-only delay remain unverified.

## Historical baseline · R.6–R.10

The following diagnosis describes the earlier build at `c5c0d42`. The sections below are historical reference. Follow the active checklist above for current work.

### Earlier incident and source findings

The failing production asset was `index-DC9PAn7P.js`. Two different session conditions matter. The original orphan returned missing history. The newly reported crash link returned **valid history with repeated thinking and tool-call blocks** and an active task during diagnosis. Preserve both records. The specific task the owner tried to stop subsequently reached `cancelled` via a bodyless API request. Do not retry it. Use the owner-supplied crash link privately for read-only validation. Recreate all failures with synthetic data.

### R.6 — Refresh crash and stale navigation

- The deployed stack maps `x9` at line 14 to `lib/message-display.ts:isEmptyThinkingBlock` and `lce` at line 337 to `components/MessageView.tsx:AssistantMessageView` under `web/src/pi-web/`. The renderer reads `block.type` from an undefined slot. In `lib/streaming-message.ts`, writing a later content index into an empty array leaves holes. Spreading the array on the next update materializes undefined entries. Reproduce with a tool at index 1 after a missing thinking block, plus reconnect and repeated tool rounds. Verify the actual producer before declaring the cause resolved.
- `useAgentSession.ts` opens an unpinned stream for a selected session even while idle. Promotion can replace a pinned connection. Mount reads active state but loses the task ID. Inspect `lib/agent-event-connection.ts`, `argus-api.ts` and `src/api/routes/native-stream.ts`. Restore the exact active task and cursor. Never replay a finished run into an idle history view.
- `AppShell.tsx` can restore from both tab storage and workspace memory. `SessionSidebar.tsx` searches the first page only. Give the operator a reliable escape at `/` even with both stores populated. Explicit saved links still open their own history. A first-turn 404 while the corresponding task is queued/running can mean Pi has not flushed the file. Distinguish this from an orphan and from network, discovery or ownership failures.

### R.7 — Stop returns HTTP 500

- `argusFetch` sets JSON content type even without a body. `cancelNativeTask` posts no body. Fastify rejects empty JSON before the handler and `src/api/server.ts` maps errors to 500. The service logged an empty JSON body error. The same task's bodyless POST without that header returned 200 and eventually cancelled. Exercise the exact browser request through Fastify and check the terminal task state.
- Check `handleAbort` during submit, after reload and while waiting for tool approval. The current fallback can abort the shared Pi process's active work without a matching task. Follow task cancellation through TaskManager, NativeEngine, relay, worker queue clearing and Pi settlement. Guard delayed aborts and pending grant waits against a run change. A cancelled task must never start queued work or consume a later run's grant.

### R.8 — Live thinking disappears

- Installed Pi 1.12 reads `command.level` for `set_thinking_level` and writes `thinkingLevel` on native history entries. `worker/src/pi-rpc.ts:submitTurn` sends `thinkingLevel` before changing model. `worker/src/session-history.ts` reads only `level`. Verify supported levels after model selection and keep legacy records readable.
- `lib/argus-event-source.ts` marks `run.started` as started without emitting the assistant snapshot the reducer needs. It sends thinking deltas without a block start and routes all answer text to index zero. Preserve distinct ordered blocks through tool rounds. Check the adapter's terminal events against the hook's pending-prompt flag. Prove visible streaming before history reload, including after a cursor gap. Only display actual provider-supplied thinking through the existing private UI. Never synthesize or durably log reasoning.

### R.9 — Browser attempts to load file URLs

The owner observed a Firefox security error for `file:///`. Its exact origin remains unconfirmed. Inspect actual rendered links, images, previews and asset requests. `lib/markdown.ts` allows file links and `components/MarkdownBody.tsx` can retain the raw href even with a click handler. Resolve approved local paths through the scoped file API only. Keep unsupported targets inert. Do not loosen browser or server protections.

### R.10 — Why earlier tests missed these failures

`scripts/browser-verify.mjs` can count a marker echoed in the user's own prompt as persisted output. It waits for Stop to disappear without pressing it. Its mobile path only opens the composer. Replace these assertions with assistant-role, task and native-history checks. Include actual refresh during tool use, a live thinking observation, a real Stop click, a successful next turn and Firefox file handling. Use the [current acceptance checklist](../backlog/CHAT_RELIABILITY_RECOVERY_BACKLOG.md).

## Original R.1–R.5 plan and evidence

The sections below describe the earlier `88f5f12` baseline. Reuse relevant design constraints and tests. Current priorities and completion criteria above supersede older ordering and handoff instructions.

## Outcome

The owner can open Argus at `http://127.0.0.1:8090`, start a chat from any view, see and choose a real local Pi model, send a message, receive a reply, continue it, switch models, reopen saved CLI/web sessions, and recover from a missing session without losing unsent input. Git status is independent of chat. The existing Pi Web components, real shared Pi profile, audit history, local-only inference, ownership fence and Compose deployment remain the foundation.

Do not spend time on secondary parity until the ordinary chat workflows in the [backlog](../backlog/CHAT_RELIABILITY_RECOVERY_BACKLOG.md) work in the deployed app. Preserve historical rows and all existing profile files. Follow AGENTS.md; reuse the existing task, bridge and worker pipeline.

## Evidence and diagnosis

The owner supplied `/?session=ns_abxZll1PqgrVlF0JGEG8HUyb` and observed missing history, model-switch rejection, model-less submission, difficulty starting a chat and `git_denied`. Read-only HTTP requests to the running application reproduced the following on December 29.

| Request                                                | Observed result                                                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `/v1/health`                                           | 200, Argus 0.1.0, Pi 1.12.0, status ok                                                                              |
| Reported session metadata                              | 200, busy false, message count null, cwd null, stored project scope `/Volumes/Projects/workspace/argus-ops`         |
| Reported session active-run                            | 200, busy false, a run identifier exists                                                                            |
| Reported session history (`limit=1`)                   | 404, `session_file_missing`                                                                                         |
| Native model catalog                                   | 200, 10 entries, a configured default, `ollama` entry for `hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M` marked available |
| Git status for `/Volumes/Projects/workspace/argus-ops` | 200                                                                                                                 |
| Git status for `/Volumes/Projects/workspace`           | 403, `git_denied`                                                                                                   |

The metadata, history and model catalog requests were read-only. No live prompt, model switch, session creation or profile mutation was performed during this planning investigation. The live API confirms the failure state but does not prove how this specific reference became orphaned, why the workspace-root Git command failed internally, or whether the running images exactly match `88f5f12`. Those must be established during implementation where relevant.

### 1. The session catalog exposes historical rows as executable sessions

`src/api/routes/native-sessions.ts` (`reconcile`, `view`, list/detail/history) inserts missing catalog mappings from worker discovery. It then lists every database row, including those no longer present in discovery. It also retains previous discovery results on failure. `web/src/pi-web/argus-api.ts` (`listNativeSessions`) maps null message count to zero and falls back to stored project scope, creating an ordinary-looking selectable chat. `useAgentSession.ts` (`loadSession`, around line 630) clears the error and returns null on any HTTP 404. The missing session can consequently look like an empty conversation that still accepts model selections and prompts. `src/ingest/native-dispatch.ts` accepts a mapped ref and defers the actual file check to the worker. The resulting rejection is correct for an unknown target, but the UI exposes a broken execution path.

Pi 1.12 creates an ID before flushing a session file. The last repair permits only the currently verified unsaved ID (see `worker/src/pi-rpc.ts`, `isActiveUnsavedSession`, `submitTurn`, `switchToSession`). This repairs the immediate first turn. A native ID created before the first message can become unusable when another draft or command changes the active runtime, or the worker restarts. `session_history` is file-only and treats even a legitimate unsaved session as missing. System/Tools inspection can eagerly allocate the unsaved native ID. The previous C.1 recovery/catalog item was explicitly left unchecked.

### 2. Model identity is corrupted and first-turn selection is discarded

`web/src/pi-web/hooks/useAgentSession.ts` (`handleModelChange`) sends `{ type: 'set_model', provider: 'ollama', modelId: 'hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M' }`. `worker/src/pi-rpc.ts` (`sessionCommand`, around lines 804–813) splits the model ID at `/` even when an explicit provider is already present. It will call Pi with provider `hf.co` and ID `LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M`. Both fields are wrong for that catalog entry. Prompt submission (`submitTurn`) and `worker/src/execution-server.ts` also interpret slash-delimited model strings. Audit title generation and any other model-ID boundary for the same ambiguity. Use exact provider/model pairs and preserve the entire model ID.

The first new-chat prompt path has an independent defect. `ensureNewSession` reads model/thinking overrides then discards them (`void selectedModel`, `void selectedThinkingLevel`); `handleSend` only emits `set_model` when a session ID already existed before the prompt. The fresh create branch sends `prompt` without `modelId` or `thinkingLevel`, even though `lib/agent-client.ts` supports both fields. This can produce a reply from the wrong model while appearing successful. `loadModels` also substitutes the first catalog entry when the configured default is absent from the displayed list. `ChatInput.tsx` clears input and sends without checking for an effective model. Existing model selection errors on an allocated new session are logged without a visible failure.

`worker/src/profile-models.ts` derives catalog from configuration, sets `available: true` for every matching entry, and `native-resources.ts` can fall back to legacy mirrors when worker catalog is empty or unreachable. This does not establish that Pi can actually select the model. Verify the running Pi registry, configured local endpoint policy, and enabled/default semantics. A configured valid default can count as the selection only when rendered truthfully. No valid effective model means the composer must retain input and explain how to choose one.

### 3. New chat is coupled to project/sidebar state

`SessionSidebar.tsx` (`handleNewSession`, header button) returns early and disables the action when `selectedCwd` is empty. `AppShell.tsx` provides the sidebar with `selectedSession?.cwd ?? newSessionCwd ?? null`; `handleNewSession` itself correctly resets the selected session and writes the draft URL, but needs a usable cwd. A stale/deep-linked session without a discoverable cwd and a cold browser without selection can strand the operator. The label is merely `New`, and failure views lack a dedicated new-chat recovery action. The owner should always have an accessible `New chat` path, resolving the existing approved workspace or showing the existing project picker when choice is needed.

### 4. Git errors are collapsed into denial

`worker/src/git-service.ts` validates paths then calls `git -C`. `worker/src/execution-server.ts` catches every Git exception and emits HTTP 403 `git operation denied`; `native-git.ts` repeats the classification. Ordinary non-repository directories, wrong paths, Git failure, and true scope denials become indistinguishable. `FileExplorer.tsx` starts Git status on cwd changes and `GitView.tsx` groups status, branches and diff in one `Promise.all`. The live project succeeds and the workspace root fails, so investigate the actual root and project selection, mount/path mapping, and Git error under the worker identity before changing policy. Approved repository reads should work. Git is supporting information and must have no effect on the composer or session creation.

### 5. The evidence was narrower than the handoff claimed

`PHASE_CHAT_CORE_REPAIR.md` documents missing stale-reference UI and restart recovery; the browser evidence covers a fresh default-model session and reload. `PHASE_PARITY_COMPLETION.md` says synthetic browser verification was not run. `scripts/browser-verify.mjs` skips chat unless two variables are set, hardcodes real profile inventory expectations, and starts from a clean/default view rather than the reported broken URL. It sends the same prompt twice and waits for the same expected text with `.first()` both times, so the second assertion can pass on the first reply after a failed second turn. It also treats transport failures as failed API requests but misses most HTTP 4xx/5xx responses.

The worker mock (`worker/test/fixtures/fake-pi.mjs`) always reports the same session ID/model and accepts arbitrary model strings. `native-smoke.sh` uses one simple model ID, and its missing-ref check uses a ref with no database row. Neither reproduces the present slash-ID, stale mapped ref, two drafts, changed model, worker restart, or non-repository scope. A large passing suite and healthy API therefore coexist with unusable normal chat. The earlier fixes and evidence remain useful only for the tested paths.

## Additional failure paths found in source review

These are code observations at the baseline. Reproduce the user-visible effects in isolated Compose. The previous track's checked boxes do not establish that these paths work.

### R.1 — A second send can observe the first run

- `web/src/pi-web/hooks/useAgentSession.ts` discards the task ID returned by `lib/agent-client.ts`. `src/db/store.ts` looks for a matching session in only the latest 50 global submits. A queued task can have no bridge run yet. `src/api/routes/native-stream.ts` can attach to an old run, reset a reconnect cursor on first binding, and advance even an explicitly selected run. Frames omit run identity. `lib/argus-event-source.ts` opens by ref alone. Carry the accepted task through dispatch to its own run and cursor. Reuse `GET /v1/tasks/:id` for terminal reconciliation, including failure before a stream exists.
- `argus-api.ts:fetchAgentState` returns idle for both a one-entry history read and a failed read. The hook reconciles every 15 seconds and on visibility/online changes. This can end a slow turn and clear its model. The session busy column is set by resume and does not track task transitions. Restore queued/running state on reload from actual tasks. An unavailable observation leaves the outcome unresolved.
- `src/api/server.ts` sends `dispatch_rejected`. The adapter converts API errors to `command_failed` and only recognizes `prompt_rejected` with `accepted: false`. Upload failure can also enter the ambiguous-send path. The client supplies no idempotency key. `src/ingest/native-dispatch.ts` checks a key before awaiting submission and records it afterwards, without checking request identity. Exercise concurrent duplicate requests and lost acknowledgments.
- `worker/src/pi-rpc.ts` maps `agent_settled` to `run.done`. `src/pi/native-engine.ts` constructs final text from deltas and `src/tasks/manager.ts` can complete on nonempty output. Check the pinned Pi terminal message and retry semantics, especially after partial output, provider failure or Stop. The hook's current session-command abort clears the shared queue without proving the target. Route Stop through the accepted task's cancel path and verify worker effects.

### R.2 — Filtering the catalog can break recovery

- `components/SessionSidebar.tsx` skips initial restore on an empty list and searches only loaded rows. `listNativeSessions` defaults to the first 200. Removing stale rows alone can bypass the error view entirely. Resolve explicit links independently of sidebar pagination and remembered workspace state. Detail currently uses a discovery cache populated by list. Test direct entry before list completion and a slow old response arriving after New chat.
- `worker/src/session-discovery.ts` stops at file/depth limits and skips unreadable directories. `worker/src/session-history.ts` returns null on read errors too. Distinguish incomplete evidence from confirmed absence. During a first turn the task can already exist while the native file is still pending.
- `lib/draft-store.ts` stores only text and images in a memory Map. `components/AppShell.tsx` parks drafts by cwd and restores a new key on reload. Preserve independent draft identity, including two drafts in the same project. Keep recoverable content bounded and private to the tab, clear it on successful consumption or explicit discard, and never put prompt or image bytes in URLs, logs or evidence.
- `newSession` can respawn Pi for a different cwd. `submitTurn` validates a saved header but does not itself change process cwd, and `switchToSession` takes a different path. Verify actual tool cwd after A → B → A and avoid switching sessions for background reads. Never assume a successful switch or an allowed model proves the requested session was opened.

### R.3 — Selection must survive history, protocol and execution

- `historyToSessionData` derives model and thinking from changes inside the returned page. Worker history defaults to file order unless a leaf is given, drops assistant model/stop metadata and reads only `level` on thinking changes. Recover effective state for the selected Pi branch independently of pagination. Keep per-reply attribution separate from a subsequent explicit model change. Preserve full history export.
- The hook builds thinking choices by bare ID while `ChatWindow.tsx` looks up provider and ID. The API advertises and accepts `max` but `shared/runner-protocol/src/envelope.ts` submit stops at `xhigh`. Check actual Pi support per model, apply model before thinking and verify the effective pair and level. Align the HTTP, runner, relay and worker shapes, including applicable strict key lists in `validation.ts`. Exercise the real transport. Keep unsupported options out of the picker.
- Native `getState()` in `src/pi/native-engine.ts` supplies no model and can report a run ID as a session ID. TaskManager uses that state to write model fields on transition and execution creation. Preserve requested identity and record confirmed execution identity from the worker. Test correlation across task, execution, worker, gateway request and saved reply. Return only sanitized fields needed by the UI.

The [current backlog](../backlog/CHAT_RELIABILITY_RECOVERY_BACKLOG.md) defines R.6–R.10 acceptance and the [phase notes](../progress/phases/README.md) track evidence.
