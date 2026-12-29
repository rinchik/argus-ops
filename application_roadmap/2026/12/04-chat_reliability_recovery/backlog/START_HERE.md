# Start here — restore reliable chat

Read repository `AGENTS.md`, the [master plan](../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md), then the first unchecked item in the [backlog](CHAT_RELIABILITY_RECOVERY_BACKLOG.md). Execute every item in order, committing each verified logical slice. The previous track's general UI parity is deferred until the real chat workflow works.

The running API already reproduced the missing-file ref and Git denial; source analysis found the exact slash-ID parsing and first-prompt model omission. Reproduce those using synthetic fixtures and fix them. Follow the existing Compose scripts and actual Pi 1.12 behavior. Preserve all existing profile/session data and Argus history. Avoid routine handoffs and additional preflight steps. [Glimmer implementation prompt](GLIMMER_PROMPT.md) is the copy-ready objective.

Record each completed phase under [progress](../progress/phases/README.md). Full completion is a working, deployed application with the acceptance scenarios in R.5 verified. Continue through recoverable failures, leave the app running at `http://127.0.0.1:8090`, and do not push.
