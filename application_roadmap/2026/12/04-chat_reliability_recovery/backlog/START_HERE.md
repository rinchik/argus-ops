# Start here — reopened chat recovery

Local Muse Glimmer owns the next implementation pass. Start at **R.6** in [the backlog](CHAT_RELIABILITY_RECOVERY_BACKLOG.md) and continue through R.10. Follow [AGENTS.md](../../../../../AGENTS.md). The [implementation prompt](GLIMMER_PROMPT.md) contains the assignment. Use the [current incident diagnosis](../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md) above the historical sections and the [progress index](../progress/phases/README.md).

1. Reproduce and fix the refresh crash, stale redirect and mistaken missing-session state.
2. Verify task-scoped Stop, live thinking and safe local-file handling. Extend rendered tests as each fix lands.
3. Deploy through the existing native Compose project. Prove the owner workflow in the browser. Leave the app running and do not push.

The previous R.1–R.5 handoff is partial evidence. Reuse working changes. Resume at the first unchecked R.6–R.10 item after a context reset. Older ordering and completion instructions are superseded.
