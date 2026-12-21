# Development plan: interaction visibility and capability parity

- Status: **planned, not implemented** — documentation only. No code, schema,
  configuration, or runtime behaviour changes are made by this plan.
- Date: 2026-12-21
- Triggering reports (operator, Discord, 2026-12-21):
  1. `rinchik` sent `!status`; Argus replied `No tasks yet for this conversation.`
     — the interaction is **invisible in the dashboard**. The operator expects
     to see _who sent what and when_.
  2. A task asking whether the cam server was up was answered with
     "I can't check" — the container Pi only had read-only file tools
     (`read,grep,find,ls`) and an empty workspace, while the host Pi instance
     can inspect files, run commands, query the library/life-index
     extensions, and search/fetch the web. The bot is therefore "pretty
     useless" for its stated purpose: infrastructure monitoring/diagnostics.

## 1. Root-cause analysis (verified against the code, 2026-12-21)

### 1.1 Why `!status` is invisible

`src/discord/adapter.ts` handles control commands **directly** and never
persists anything:

| Inbound           | Current behaviour                                                                                                 | Persisted?                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Plain text (task) | `TaskManager.submit()` → `store.createTask()` + `appendMessage(role='user')`; assistant result appended on finish | Yes (task + user/assistant messages)                                          |
| `!continue`       | `TaskManager.continueTask()` → same persistence path                                                              | Yes (as a new task)                                                           |
| `!status`         | `ops.listTasksForConversation()` then `sendTo(...)`                                                               | **No** — neither inbound nor reply                                            |
| `!help`           | `sendTo(HELP_TEXT)`                                                                                               | **No**                                                                        |
| `!abort`          | `ops.cancel()` then `sendTo(...)`                                                                                 | **No** (the task transition itself is audited; the command and reply are not) |
| Denied message    | debug log only, silent                                                                                            | **No** (by design — see ADR-0008; dashboard Audit page says "unavailable")    |

The schema compounds this. `messages` (migration v1) has only
`conversation_id, task_id, role ('user'|'assistant'|'system'), content,
created_at` — **no sender id, display name, Discord message id, direction,
or command kind**. `conversations` has `channel_id`/`guild_id` only.
`GET /v1/conversations/:id/messages` and `web/src/pages/ConversationDetail.tsx`
therefore can only render role + content + timestamp; attribution is
impossible even for tasks that _are_ persisted.

### 1.2 Why the agent cannot check the cam server

- `ARGUS_PI_TOOLS` defaults to `read,grep,find,ls`
  (`src/config/index.ts`, `.env.example`, `docker/pi-config/agent-instructions.md`).
  There is no shell, edit/write, HTTP, or service-probe tool, and
  `PiClient` passes `--tools` as the hard boundary before any extension
  flags. `bash` is refused by design, not by accident.
- The container workspace is seeded with only `AGENTS.md`
  (`docker/workspace-default/`), so `find`/`grep` find nothing about the
  homelab.
- The container Pi runs from the isolated `argus-pi-config` volume
  (ADR-0006). The host Pi's packages — `pi-library`, `pi-life-index`,
  `pi-web-search`, `pi-memory`, `pi-repo-map`, the `image-generation`
  skill — are not installed, mounted, or loadable in the container.
- The container's only configured egress is Ollama
  (`host.docker.internal:11434`) and the Discord gateway. Nothing in the
  agent's context describes where cam-server, Forgejo, LifeIndex, the
  Library API, Caddy, etc. live. See `docs/runbook.md` for the audited
  inventory this plan is based on.

**Important framing:** "parity with the host Pi" cannot be taken literally
without overturning standing constraints (AGENTS.md: fail-closed tool
allowlists, no shell interpolation, no host Pi/SSH mounts, read-only API,
no auto-replay). This plan therefore defines _capability profiles_ with
explicit operator opt-in, instead of silently widening the default.

## 2. Decisions required before implementation (gates)

| #   | Decision                                | Options                                                                                                                                                                                                  | Default if deferred            |
| --- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| D1  | Tool profiles                           | (a) `read-only` only (status quo); (b) add a `diagnostics` profile (HTTP probe extension, no shell/write); (c) add a `full` profile (`bash,edit,write` + diagnostics, approvals-gated for state changes) | (a)                            |
| D2  | Denied attempts in the dashboard        | (a) log only (status quo); (b) redacted internal audit row (sender/channel/reason/time, no raw text, no reply)                                                                                           | (a)                            |
| D3  | Extension installation                  | (a) read-only bind mounts of the extension checkouts; (b) `pi install` inside the container from Forgejo (needs an SSH key — forbidden to mount the host's); (c) vendored copies in the image            | (a)                            |
| D4  | Network reachability from the container | Rebind loopback-only services (LifeIndex ingress `127.0.0.1:8787`, cam `hls-web` default `127.0.0.1:8082`) to LAN/`0.0.0.0`, or accept host-side probes only                                             | No rebinds; document limits    |
| D5  | Web search in Argus                     | Allow `web_search`/`web_fetch` (external providers; global privacy rule: sanitised queries, never secrets/internal IPs/source) or keep Argus LAN-only                                                    | LAN-only                       |
| D6  | Homelab context delivery                | Merge a distilled runbook into the seeded `agent-instructions.md`, or add a second appended-prompt file                                                                                                  | Merge into seeded instructions |

No phase below D1–D6 may start without the relevant decision recorded
as an accepted ADR (see `docs/decisions/ADR-0018-*.md` and
`ADR-0019-*.md`, both **proposed**).

## 3. Phase 1 — Persist every interaction (who / what / when)

1. **Migration v2** (`src/db/migrations.ts`): add nullable columns to
   `messages` — `direction` (`inbound`/`outbound`), `kind`
   (`task`/`command`/`ack`/`result`/`error`/`progress`/`denied`),
   `sender_id`, `sender_display_name`, `external_message_id`
   (Discord snowflake), `sent_at` (sender-side timestamp, distinct from
   `created_at` = persisted time). Nullable so existing rows and the
   TaskManager paths keep working; upgrade path **and** clean-database
   path both tested. FTS5 index is on `content` only — triggers
   unchanged; decide explicitly whether control-command text is FTS-
   searchable (recommended: yes for inbound, no for outbound help text
   noise — record in the implementing ADR).
2. **Adapter instrumentation**: record inbound once, after authz passes
   (D2 aside), with `message.author.id`, `message.author.username/tag`,
   `message.id`, `message.createdAt`, raw `message.content`, parsed
   `kind`; record each outbound reply at the `sendTo` choke point
   (covers help/status/abort/continue/ack/error/progress uniformly).
   Task-bound messages keep `task_id`; command-only interactions use
   `task_id = NULL` (schema already allows it).
3. **Store/API**: extend `MessageRow` and `appendMessage`; no new endpoint
   required initially — `GET /v1/conversations/:id/messages` returns the
   new fields. Add `kind`/`direction` filters only if the dashboard
   needs them.
4. **Tests**: adapter tests asserting `!status` and `!help` write inbound
   **and** outbound rows with sender/time; `!abort` records the command
   even when the task is not found; bots still ignored; denied messages
   write nothing (D2=a) or only the audit row (D2=b).

**Acceptance**: after `!status` on a fresh conversation, the dashboard
shows two entries — `rinchik: !status` (inbound, with Discord timestamp)
and the Argus reply (outbound) — in the same conversation thread.

## 4. Phase 2 — Dashboard attribution

1. `ConversationDetail`: render sender display name/id, direction and
   `kind` badge, `sent_at` (with `created_at` on hover/title), Discord
   message id, and a link to `task_id` when present. Outbound entries
   styled distinctly from inbound (today only role is shown).
2. `Overview` "recent messages": include sender + kind, not role alone.
3. If D2=b: Audit page gains the denied-attempt feed; if D2=a, keep the
   current honest "unavailable" note.
4. Frontend tests for rendering an attributed inbound/outbound pair.

**Acceptance**: an operator can answer "who sent what and when" for any
conversation from the dashboard alone, without reading container logs.

## 5. Phase 3 — Diagnostics capability profile (answers "is cam up?")

1. Add a Pi extension registering a single `probe_http` tool: GET only,
   allowlisted host:port pairs (config, e.g. `cam-api`, `mediamtx`,
   `life-index`, `library`), 5 s timeout, 64 KiB cap, no redirects to
   non-allowlisted hosts, returns status + first bytes + elapsed time.
   This is _not_ `bash`/`curl` — no shell, no arbitrary command.
2. Config: a profile selector replacing the bare `ARGUS_PI_TOOLS` default
   handling, e.g. `ARGUS_PI_PROFILE=read-only|diagnostics|full`
   (diagnostics = read-only tools + `probe_http`). Default stays
   `read-only`. `--tools` remains the hard boundary; extension-registered
   tools outside the allowlist stay disabled (existing invariant).
3. Seed the container Pi with the extension (read-only mount per D3) and
   the `docs/runbook.md` service table (per D6) so the agent knows
   `cam.home.arpa`, `http://…:8082/api/health`, `mediamtx:9997`, etc.,
   instead of guessing.
4. Tests: probe extension unit tests (allowlist rejection, timeout,
   truncation); PiClient spawn tests asserting profile → `--tools` argv;
   gated live test that the profile actually answers a health probe.

**Acceptance**: with `diagnostics` enabled, asking "is the cam server up?"
returns observed health-check results (HTTP status / unreachable), with
the probe target and timestamp stated — not a refusal.

## 6. Phase 4 — Extension parity (library, life-index, web search)

Host inventory (verified 2026-12-21, `~/.pi/agent/settings.json` `packages`):

| Extension                                   | Tools                                                                            | Container blocker                                                                                                                         |
| ------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pi-library` (`library/*`)                  | `library_find_books`, `library_search`, `library_read`, `library_book_info`      | Not installed; API URL hardcoded `http://192.168.0.191:18080` (no `LIBRARY_API_URL` override); LAN reachability from container unverified |
| `pi-life-index`                             | `life_index_folders`, `life_index_search`, `life_index_read`, `life_index_stats` | Not installed; default `127.0.0.1:8787` is wrong in-container; ingress binds host loopback only (`LIFE_INDEX_API_URL` needed, D4)         |
| `pi-web-search` (`@bytetrue/pi-web-search`) | `web_search`, `web_fetch`                                                        | Not installed; needs egress + provider config (D5); its SSRF guard already blocks private/loopback targets                                |
| `pi-memory`                                 | `memory_*`                                                                       | **Excluded by default**: host memory is personal data; container agent dir starts empty. Revisit only as a deliberate, separate decision  |
| `pi-repo-map`                               | repo-map tools                                                                   | Optional; low priority, same mount/install mechanism as above                                                                             |
| `image-generation` skill                    | MLX image generation                                                             | **Excluded**: Apple MLX is host-only; cannot run in the Linux container                                                                   |

Work: install per D3, add the extension tools to the relevant profile's
`--tools`, set `LIFE_INDEX_API_URL` (and any proxy config) via
`ARGUS_PI_*`/environment, verify each tool end-to-end from the container
in the gated live suite, and update `docs/pi-resources.md` + the
Resources page inventory. `pi install` inside the container writes only
to the container agent-dir volume — never the host config.

## 7. Phase 5 — `full` profile (only if D1=c is approved)

`bash,edit,write` inside the container only: workspace-writable, no host
mounts, no Docker socket, no host Pi/SSH config, approvals-table wiring
(ADR-planned, currently schema-only) required before any state-changing
tool use. This phase also re-opens ADR-0009/AGENTS.md constraint 4
documentation and must not be merged into Phase 3. If D1=c is rejected,
Phases 1–4 are still a complete, useful outcome.

## 8. Verification & rollout

- All gates through Compose (`docker compose --profile test run --rm test`
  = `verify`), plus the gated live suite (`ARGUS_INTEGRATION_TESTS=1`)
  for Phases 3–4 against real Pi/Ollama and the real LAN services.
- Migration v2 tested on both an upgraded v1 database and a fresh one.
- Rollout is a rebuild + `docker compose up -d --build`; named volumes
  (`argus-data`, `argus-pi-config`) are preserved. Enabling a new
  profile is an operator `.env` change + restart — never a code default
  change without a new ADR.
- Docs updated in the same commits as the behaviour: `docs/data-model.md`,
  `docs/api.md`, `docs/dashboard.md`, `docs/pi-integration.md`,
  `docs/security.md`, `docs/runbook.md`.

## 9. Non-goals

- No REST write endpoints, no dashboard actions, no login (unchanged).
- No host Pi config/session/memory mounting, ever.
- No auto-replay, no destructive maintenance, no Docker-socket access.
- No commercial inference; web search (if approved) is retrieval only.
