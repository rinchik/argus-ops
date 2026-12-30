# Implementation prompt for local Muse Glimmer

Argus Ops is better after R.6–R.10, but thinking still appears as one clipped line and disappears when the answer finishes. Fix that first. Then check the entire exposed product against actual Pi CLI behavior and the intended Pi Web and Argus workflows. Implement, deploy and verify the repairs.

Read `AGENTS.md`, then `application_roadmap/2026/12/04-chat_reliability_recovery/backlog/START_HERE.md`. Execute [R.11–R.15](PI_CLI_PARITY_RECOVERY.md) continuously. The [master plan](../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) contains five isolated reproductions against `8140494`. Preserve working R.1–R.10 behavior.

1. Fix both the one-line ThinkingBlock preview and the automatic Process details collapse. Match Pi's multiline default and explicit hide/show choices. Keep supplied thinking readable in order through tool calls, the final answer, another turn and reopening when Pi saved it. Verify slow delivery and a burst completing in one tick.
2. Trace actual streaming timing through to browser paint. The previous 182 curl frames cannot establish visible rendering or locate buffering. Repair lost assistant rounds, mismatched tool results, history and lifecycle defects. Never fabricate thinking or store it in Argus.
3. Exercise every exposed control using the R.14 inventory. Check what the user sees, what actually happened and what survives reload. Fix broken supported actions. Preserve legitimate restrictions. Keep unsupported and unverified cases explicit.
4. Prove the critical workflows in Chromium and Firefox at desktop and mobile widths. Assert readable content, assistant replies, task outcomes and saved history. A skipped Stop, prompt echo, hidden DOM text or green test total cannot establish success.

Use isolated Compose fixtures for tests and failures. Deploy verified chat improvements promptly. Validate the final running build at http://127.0.0.1:8090 with the real Pi profile under existing exclusive browser ownership. Use new chats for live writes. Preserve historical sessions, drafts, settings and browser state. Never run a competing CLI or record private content.

Continue until the acceptance scenarios pass or a genuine external blocker remains. Commit small verified changes locally. Record redacted results by scenario and build, separate synthetic and live findings, and name any unresolved case. Leave the application running. Do not push.
