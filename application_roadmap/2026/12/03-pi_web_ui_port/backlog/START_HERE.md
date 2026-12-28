# Start here — implement the real Pi Web interface

Read [AGENTS.md](../../../../../AGENTS.md) and the [implementation cards](PI_WEB_UI_PORT_BACKLOG.md).
Use the pinned source already available at `/private/tmp/piweb-quarantine/src` (commit
`0876cf4eecdc345da3a58f4418d5af96e45b33e7`). The [master plan](../plans/PI_WEB_UI_PORT_MASTER_PLAN.md)
and [feature/API map](../plans/PI_WEB_FEATURE_MAP.md) identify the exact donor files and expected behavior.

Start with UI.1 and continue through UI.6. Use upstream React components and styles directly wherever
safe; adapt transport/framework imports to the existing Vite/Fastify app. Do not invent another layout
or create mock UI for the normal app. Preserve the current running backend, actual shared Pi profile,
local model and historical statistics. No login, readiness status, mandatory diagnostic preflight, VPN
work or separate reviewer checkpoint. Fix real errors, use focused tests, and run the full verification
once for the completed runtime. Keep small commits and a concise checkpoint in the progress note.

Completion means the actual application URL presents the working Pi Web-style interface and all
applicable upstream features. Continue without stopping between cards. Deploy the finished changes
through the existing Compose project and provide one consolidated handoff. Do not push.
