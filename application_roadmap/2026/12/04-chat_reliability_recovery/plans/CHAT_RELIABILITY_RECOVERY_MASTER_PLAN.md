# Argus Ops chat reliability recovery

**Status:** implementation required. Baseline `88f5f12` (2026-12-29). This track takes immediate priority over outstanding UI parity work.

## Outcome

The owner can open Argus at `http://127.0.0.1:8090`, start a chat from any view, see and choose a real local Pi model, send a message, receive a reply, continue it, switch models, reopen saved CLI/web sessions, and recover from a missing session without losing unsent input. Git status is independent of chat. The existing Pi Web components, real shared Pi profile, audit history, local-only inference, ownership fence and Compose deployment remain the foundation.

Do not spend time on secondary parity until the ordinary chat workflows in the [backlog](../backlog/CHAT_RELIABILITY_RECOVERY_BACKLOG.md) work in the deployed app. Preserve historical rows and all existing profile files. Follow AGENTS.md; reuse the existing task, bridge and worker pipeline.

## Evidence and diagnosis

The owner supplied `/?session=ns_abxZll1PqgrVlF0JGEG8HUyb` and observed missing history, model-switch rejection, model-less submission, difficulty starting a chat and `git_denied`. Read-only HTTP requests to the running application reproduced the following on December 29.

| Request | Observed result |
| --- | --- |
| `/v1/health` | 200, Argus 0.1.0, Pi 1.12.0, status ok |
| Reported session metadata | 200, busy false, message count null, cwd null, stored project scope `/Volumes/Projects/workspace/argus-ops` |
| Reported session active-run | 200, busy false, a run identifier exists |
| Reported session history (`limit=1`) | 404, `session_file_missing` |
| Native model catalog | 200, 10 entries, a configured default, `ollama` entry for `hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M` marked available |
| Git status for `/Volumes/Projects/workspace/argus-ops` | 200 |
| Git status for `/Volumes/Projects/workspace` | 403, `git_denied` |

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

## Implementation priorities

1. Reproduce the reported flows in synthetic Compose and make the real diagnostics distinguish actual outcomes.
2. Make drafts and persisted sessions coherent end to end, including stale deep links, restart and navigation. Provide an obvious recovery/new-chat action from every state.
3. Make model selection authoritative at the worker and transmit the exact selected pair and thinking value through first and later prompts. Keep the send button and Enter behavior aligned with model/session availability; retain drafts on refusal.
4. Separate Git state from chat and return actionable Git outcomes consistent with the actual path and authorization.
5. Exercise the entire browser workflow, verify the corresponding distinct tasks and real synthetic Pi session files, deploy the reviewed build and privately repeat harmless owner-profile workflows. Leave the app running.

The detailed [backlog](../backlog/CHAT_RELIABILITY_RECOVERY_BACKLOG.md) defines concrete acceptance, with compact notes under [progress](../progress/phases/README.md). Only after chat works should the existing Pi Web backlog resume.
