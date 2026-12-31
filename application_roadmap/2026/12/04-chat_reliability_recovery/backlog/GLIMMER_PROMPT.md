# Local Muse Glimmer · Fix new-chat latency

Read `AGENTS.md`, then execute `application_roadmap/2026/12/04-chat_reliability_recovery/backlog/START_HERE.md` on top of `df01c7c`. Read only the current review at the top of the linked master plan before starting.

Fix turn two first. In isolated Pi 1.12.0, the first reply created the session file but Argus still marked it unsaved. Turn two reloaded the same session and changed a timestamped synthetic system prompt. Reconciling saved state once prevented both. Add a permanent regression and fix the transition in both worker paths. Preserve memory and genuine session switches.

Measure three matched turns in the deployed browser before and after. Submit each once. Investigate any remaining stall. Verify Stop followed by an actual reply and exercise automatic compaction at the deployed 32,768-token threshold. Report measured outcomes and any unverified cases separately.

Reuse passing work. Run the required checks, deploy, update the phase note, commit locally and leave the app running at http://127.0.0.1:18090. Keep the Compose default unchanged. Do not push.
