# Local Muse Glimmer · Fix long chats and SSH

Read `AGENTS.md`. In `application_roadmap/2026/12/04-chat_reliability_recovery/backlog/`, execute `LONG_CHAT_RECOVERY.md` (R.25–R.27) first, then `SSH_RECOVERY.md` (R.21–R.24). Both are required. Implement, deploy and verify. Reuse the existing R.16–R.20 work.

**Long chats are the top priority.** After a few messages Argus becomes unusable. Measure individual provider requests, tool rounds, cache use and browser work separately. Eliminate duplicate and oversized context, stop unproductive loops and use Pi's native compaction early enough for local performance. Preserve history, memory, useful context and CLI continuity. Verify sustained latency and recall across long conversations. Do not hide output, force New chat or silently change my profile.

**Restore SSH command execution.** The Mac already runs `ssh dell uptime`. All three aliases match. Argus routes every SSH destination through the HTTP handler. The worker gets CONNECT 200 and no SSH greeting. Fix the overlap and synthetic health-file default. Reuse existing host aliases and passwordless identities. Support remote commands beyond the static list. Automate reviewed reads and use existing exact approval for other permitted actions. Prove real remote output in chat.

Read only the relevant current findings in the master plan. Continue across both assignments, including independent work if one is blocked. Report measured before/after results and remaining limitations. Commit locally, leave the app running and do not push.
