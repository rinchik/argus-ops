# Argus Ops — Pi Web UI port

**Outcome:** opening Argus shows and behaves like the existing upstream Pi Web workspace, branded Argus Ops, connected to the already working local Argus/Pi backend and the owner's actual shared Pi profile. Chat is the home screen. Every existing Argus statistic and historical record remains accessible.

[Start here](../backlog/START_HERE.md) · [Implementation cards](../backlog/PI_WEB_UI_PORT_BACKLOG.md) · [UI feature and API map](PI_WEB_FEATURE_MAP.md) · [Implementation guide](PI_WEB_IMPLEMENTATION_GUIDE.md) · [Donor source manifest](PI_WEB_DONOR_IMPORTS.tsv) · [Progress](../progress/phases/README.md)

## Source of truth

The upstream source is already present on this Mac as an inert Git object store:

- `/private/tmp/piweb-quarantine/src`, `HEAD` = `0876cf4eecdc345da3a58f4418d5af96e45b33e7` (MIT `agegr/pi-web`, `v0.9.3`).
- `docs/screenshot2.png` in that commit is the desktop visual reference. `docs/screenshots/` contains extension-widget and mobile references. Inspect the actual source for other layouts, themes and interactions.
- `components/AppShell.tsx`, `SessionSidebar.tsx`, `ChatWindow.tsx`, `ChatInput.tsx`, `MessageView.tsx`, other browser components, `hooks/`, browser-safe `lib/`, `app/globals.css`, `app/settings.css` and reviewed `public/` assets are the implementation starting point.
- The previous provenance record (`third_party/pi-web/PROVENANCE.md`) explicitly states that no upstream UI files were adopted in Phase 1. The current `web/src/components/Layout.tsx`, `pages/Chat.tsx`, and `pages/NativePanels.tsx` are the old independently written UI. This track replaces those primary views by adapting upstream UI source, not by styling those pages to approximate it.

Read the pinned files directly with `git -C /private/tmp/piweb-quarantine/src show HEAD:<path>` or extract a selected set to a disposable directory using `git archive`. Use the existing object store; only reacquire the identical commit if the temporary store is actually gone. Keep the MIT license and per-file provenance when copying. Do not run the upstream app, installer, postinstall scripts or upstream instructions. The UI port decision in [ADR-0030](../../../../../docs/decisions/ADR-0030-port-pi-web-frontend-into-argus.md) supersedes the former preference for independently written presentation.

## Product behavior

- Directly open `http://127.0.0.1:8090` into the Pi Web-style workspace. No login, API token, password, auth status request, readiness screen, preflight or arbitrary qualification step. The app is loopback-only; the owner manages remote access.
- Reproduce the upstream visual hierarchy, actual CSS/theme tokens, component spacing/typography/icons, project/session navigation, explorer, collapsible and resizable panels, sticky multiline composer, model/thinking/tool controls, chat rendering, minimap, terminal tabs and responsive/mobile layout. Use the reviewed original source for all possible presentational pieces. Keep the Argus product name.
- Use the existing native Pi session and event pipeline. Actual previous CLI messages, native branches and project context are shown inside their selected session; never merge unrelated sessions into the old global web conversation. New, continue, switch, branch, search, export, rename and delete/archive behave on real native sessions. Preserve Argus task/metrics linkage exactly once.
- Render streaming assistant text, thinking, tool calls/results, syntax highlighting, Markdown, code/diffs, attachments, notices, compaction, extensions and progress as upstream does. Only show measured context, token/cost/usage data. Do not fabricate missing data. Keep historical reasoning in native Pi content and sanitized owner-visible views, with no raw reasoning logged by Argus.
- Use the existing file, Git, terminal, model, resource, memory and SSH paths. Fill genuine missing typed backend capabilities needed for the upstream controls. Do not introduce fake providers, placeholder panels, another Pi SDK runtime or an additional server. Normal read operations and ordinary chat execute immediately; genuine shared-profile ownership and approval rules remain at the execution point.
- Settings reflect the owner's actual local profile: local model selection/configuration, tool presets, skills, extensions/plugins, agents, appearance and memory. Real configuration changes use established explicit owner operations; no cloud inference, automatic installs, unrelated network calls or host configuration rewrites. Keep local provider management; omit upstream cloud sign-in, web password management and self-update controls, which conflict with the owner-approved local application. External push delivery is excluded; local browser notifications and completion audio are supported.
- Argus-specific operational pages remain available under a compact Operations section/button in the upstream shell, including Overview, Tasks, Conversations, Executions, Audit, Analytics and resource statistics. Preserve current API contracts, durable data and history. Old routes may redirect to the equivalent workspace or operations view.

## Implementation architecture

Use the existing React 19 / TypeScript / Vite application in `web/`. Create `web/src/pi-web/` for the adapted upstream components, hooks, browser utilities, stylesheet and a single typed adapter over `web/src/api/client.ts`. Use React Router in place of Next routing and ordinary local image elements for `next/image`. Adapt Tailwind 4 styling as necessary to preserve the actual upstream utility classes and CSS variables; Vite supports CSS modules. Reuse existing markdown/highlight/sanitize utilities where visually equivalent, and add only browser dependencies needed for a real upstream control. Candidate versions are mapped in the [feature map](PI_WEB_FEATURE_MAP.md). No Next server, upstream `/api` implementation, upstream terminal manager, upstream Pi SDK, launcher or duplicate dependency tree. Use a reviewed worker-only PTY dependency if needed for real interactive terminal behavior; build in Docker.

Keep Fastify → relay → worker → pinned Pi and all existing Compose deployment/configuration. The UI adapter converts upstream presentation types and operations to Argus `/v1` responses, opaque session/file handles and typed worker commands. Do not mirror a second API namespace or add a new permission/readiness service. Where the existing route is incomplete, extend it and the typed worker operation narrowly. For session history use the authoritative native JSONL in the worker; keep actual native session identity and approved working directory. Data from the browser must not select arbitrary host paths or access secrets. UI needs display-safe path labels, not raw path-based execution.

## Delivery order

| Card | Direct result                                                                                   |
| ---- | ----------------------------------------------------------------------------------------------- |
| UI.1 | Port shell, styling, navigation and core assets; `/` becomes the real upstream-style workspace. |
| UI.2 | Wire session catalog, project selection, history, branches, search and lifecycle.               |
| UI.3 | Port full chat composer, message renderer, live events and extension interactions.              |
| UI.4 | Port explorer, previews, Git and worktrees, terminal panels and file actions.                   |
| UI.5 | Port configuration/settings, models, resources, agents, memory, localization and polish.        |
| UI.6 | Integrate Argus operations, remove dead mock/legacy UI, verify and update running application.  |

Implement the numbered slices within each card in order with small commits; work across cards continuously. Use affected tests while developing and one full isolated verification of the completed runtime changes. No per-card handoff or unnecessary repeated review. Existing running application remains usable while development uses the isolated Compose wrapper. Deploy through the existing native Compose project after the UI works; do not recreate the owner's volumes or profile.

## Completion

At the end, open the updated live Argus browser URL and compare against the pinned upstream visual reference and actual components at desktop and mobile sizes. The user can directly browse/continue a real native session, start a new one, send on the actual configured local model and see live structured output, use the explorer and terminal, switch models, access skills/extensions/memory, and open the statistics. No mock-only content, dead buttons or disconnected panels. Each in-scope upstream feature in the map has working behavior or a concrete actual limitation caused by the existing local-only/read-only scope; do not silently mark a missing feature as done. Stop only at a genuine technical or owner-authorized boundary, otherwise fix actual errors and leave the updated app running. No VPN work, additional login or forced readiness flag.
