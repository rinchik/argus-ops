# Glimmer implementation prompt

Fix the deployed Argus Ops chat at http://127.0.0.1:8090. Implement, test and deploy all of track 04, R.1–R.5. The previous repair left ordinary chat unusable. Defer track 03 and all unrelated parity work.

Read `AGENTS.md`, then [START_HERE.md](START_HERE.md). Work from the [backlog](CHAT_RELIABILITY_RECOVERY_BACKLOG.md) and the relevant [diagnosis](../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) for each slice. Start coding in this turn. Continue through recoverable failures without routine handoffs.

## Start with the owner's path

1. Reproduce the broken deep link in isolated Compose with a mapped session whose native file is absent. The live [reported link](http://127.0.0.1:8090/?session=ns_abxZll1PqgrVlF0JGEG8HUyb) returned `session_file_missing` despite an existing mapping. Resolve links even with an empty or paginated sidebar. Show a clear recovery action. Make New chat work from there, a cold start and mobile. Preserve unsent text, attachments, project and model across navigation and reload.
2. Select provider `ollama` and exact ID `hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M`. The picker lists it but switching fails. Preserve the entire ID through set, submit, execution and saved history. Use the displayed choice and supported thinking level on the first turn and subsequent turns. Without a valid model or while switching, keep typing available and prevent prompt dispatch.
3. Follow each send from the rendered composer to its own task, run, stream and native reply. The browser currently drops the task ID, follows the latest run and reports idle even on a failed state read. Prove two distinct turns, a slow reply crossing the 15-second poll, reload while streaming, targeted Stop, failure recovery and no duplicate effects. Never replay an uncertain prompt.

## Deliver working chat

Start browser coverage in R.1. Run the R.5 desktop and mobile matrix using pinned Pi, synthetic fixtures and the isolated Compose wrappers. Fix the runner if it skips chat or depends on live inventory. Commit each tested slice locally with actual model/harness metadata and keep compact phase notes. Deploy the verified core chat increment promptly. Finish R.4 Git isolation and R.5 without delaying usable chat for Git or secondary parity.

Use the existing native Compose project, real profile and ownership handoff. Never have the worker and a host Pi CLI, including this coding session, own the same mutable profile concurrently. Keep inference local, preserve all history and avoid configuration changes, new auth, readiness screens, VPN work or broad approvals.

Privately exercise the deployed UI from the reported link and bare URL. Use New chat in the browser. In new test chats verify the default, select the reported model before first send, get two distinct replies, reload, switch to another allowed model and send, then switch back to the reported model in the saved chat, send and reopen. Check real task outcomes and persisted identity. Inspect an existing CLI chat read-only. Check both Git scopes.

Leave the application running. Report the tested build and per-scenario synthetic and live outcomes with only redacted evidence. A missing, skipped or failed case stays open. Fix recoverable problems before finishing. Stop after R.5. Do not push.
