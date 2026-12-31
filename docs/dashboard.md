# Web management dashboard

> **Version scope:** This is the 1.x dashboard documentation. The current code also includes
> browser Chat, task submission/continuation/cancellation and attachments. A full Pi Web-derived
> interface is planned in the [2.0 roadmap](../application_roadmap/README.md).

The dashboard is a React + TypeScript (Vite) single-page application served
**same-origin** by the existing Fastify container at
`http://127.0.0.1:18090` on this machine (`ARGUS_API_HOST_PORT`; compose default 8090). There is no separate frontend container, no host
Node.js requirement, and no login: Argus Ops is single-user, loopback-only,
and the dashboard is read-only.

```mermaid
flowchart LR
  Browser[Local browser] -->|same origin| API[Fastify container]
  API -->|serves| SPA[dist/web]
  API -->|/v1 read-only| DB[(SQLite)]
  API -->|SSE /v1/stream| Browser
```

## Navigation

| Page          | What it shows                                                                                                             |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Overview      | Uptime, Pi/Ollama status, active model, active/queued tasks, status counts, token totals, recent activity                 |
| Tasks         | Searchable, filterable task list; task detail with prompt, final response, executions, status history, approvals          |
| Conversations | Full-text searchable conversation browser (FTS5/LIKE), date filter, message threads with Markdown rendering               |
| Executions    | Execution Explorer: prompt, IDs, model/provider, timestamps, duration, tokens, reconstructed timeline + raw JSON          |
| Audit         | Unified audit feed (transitions, tool executions, model output, failures, cancellations, approvals) with filters          |
| Analytics     | Token usage over time, average duration, success rate, tasks by status, model and tool distribution                       |
| Resources     | Read-only Pi resource inventory (skills, extensions, prompt templates, packages) — see [pi-resources.md](pi-resources.md) |

## How it works

- **Read-only API**: the dashboard only calls `GET /v1/*`. No write endpoints
  exist, so nothing in the UI can submit, cancel, or mutate tasks.
- **History vs context**: conversations are read from the SQLite store only.
  Browsing a conversation never injects it into a Pi session
  ([ADR-0014](decisions/ADR-0014-history-vs-context.md)).
- **Model vs tool**: the Execution timeline coalesces streamed deltas into
  complete messages, but keeps _model output_ (assistant text, reasoning)
  strictly separate from _tool results_ (`tool_execution_end` payloads).
  A model claiming it did something is never presented as proof.
- **Live updates**: `GET /v1/stream` pushes a snapshot every 2 s (SSE). The
  client falls back to polling when EventSource is unavailable — notably
  when `ARGUS_API_TOKEN` is set, since EventSource cannot send headers.
- **Safe rendering**: Markdown is rendered with react-markdown +
  `rehype-sanitize` (no raw HTML, no image loads). All JSON payloads are
  rendered as text nodes with syntax highlighting.
- **Themes**: dark (default) and light, persisted in `localStorage`.
- **Layout**: persistent sidebar on desktop, collapsible drawer on mobile,
  high-density tables that scroll horizontally on small screens.

## Authentication

There is **no login, user account, or RBAC**. Access control is the
single-interface publish binding (`${ARGUS_API_BIND:-127.0.0.1}:${ARGUS_API_HOST_PORT:-8090}:8090`
in Compose — loopback by default, one LAN/VPN IP when set, never
`0.0.0.0`; [ADR-0023](decisions/ADR-0023-lan-single-interface-publish.md)) plus:

- a **Host-header allowlist** (loopback names plus
  `ARGUS_API_ALLOWED_HOSTS`, e.g. the LAN IP) against DNS rebinding — other hosts
  get `421`;
- strict security headers (CSP `default-src 'self'`, `X-Frame-Options: DENY`,
  `nosniff`, no CORS headers at all — the dashboard is same-origin);
- the optional `ARGUS_API_TOKEN` (disabled by default, unchanged). When set,
  `/v1/*` except `/v1/health` requires a bearer token; the dashboard then
  shows a clear "no login" error state instead of a sign-in form.

## Frontend development

Everything runs through Docker Compose:

```sh
# Production: build + serve from the same container
docker compose up -d --build
open http://127.0.0.1:18090

# Frontend dev server (proxies /v1 to the argus service)
docker compose up -d argus
docker compose --profile dev run --rm -p 127.0.0.1:5173:5173 dev \
  npm --prefix web run dev        # http://127.0.0.1:5173

# Gates (backend + frontend)
docker compose --profile test run --rm test        # = npm run verify
```

Frontend sources live in `web/` (`src/api`, `src/lib`, `src/components`,
`src/pages`, `src/hooks`). The production build is a separate Docker stage
(`web-build`) copied into the runtime image as `dist/web`; Fastify serves
static assets and falls back to `index.html` for client-side routes.

## Known limitations

- Read-only by design (this phase): no task submission, cancellation, or
  approval actions from the UI.
- No real-time token-by-token streaming: the timeline polls execution
  events while a task is running and coalesces them on load.
- Authorization denials are debug-logged only, not persisted, so the Audit
  page reports them as unavailable instead of fabricating entries.
- The live `get_commands` / `get_available_models` diagnostics require a
  running Pi process; filesystem inventory is shown regardless.
- Dashboard bundle includes syntax highlighting (~280 kB gzip); no code
  splitting yet.

## 2.0 Phase 1 — mock frontend shape (implemented, mock only)

The following 2.0 frontend shapes exist as presentational,
mock-backed code and are **not** wired to a live bridge yet
(live bridge is phases 3–5):

- Typed native view models and mock ports:
  `web/src/api/native-types.ts`, `web/src/features/chat/chat-port.ts`,
  `web/src/features/workspace/workspace-port.ts`.
- Session/project sidebar and Tools/Files panel toggles in
  `web/src/components/Layout.tsx` (mock data only).
- Mock composer and conversation list with fake streaming:
  `web/src/features/chat/Composer.tsx`, `MessageList.tsx`,
  `MockChat.tsx`.
- Mock resource browser and settings preview:
  `web/src/features/resources/ResourceBrowser.tsx`,
  `SettingsPanel.tsx`, `extension-config.ts`.

Existing 1.x routes (`/`, `/chat`, `/tasks`, `/conversations`,
`/executions`, `/audit`, `/analytics`, `/resources`) keep their
live API behavior and remain the operational dashboard. No
upstream Pi Web code was adopted in Phase 1
(see `third_party/pi-web/PROVENANCE.md`).
