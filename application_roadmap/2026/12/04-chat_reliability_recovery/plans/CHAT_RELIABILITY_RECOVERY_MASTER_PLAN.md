# Argus Ops chat reliability recovery

**Reopened after deployment.** Runtime baseline `c5c0d42`. Start with [R.6–R.10](../backlog/CHAT_RELIABILITY_RECOVERY_BACKLOG.md). The [R.1–R.5 handoff](../progress/phases/PHASE_R_IMPLEMENTATION.md) records partial coverage. Its completion claim is superseded by the owner's refresh crash, redirect loop, missing live thinking, failed Stop and local-file security error.

## Current incident and source findings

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
