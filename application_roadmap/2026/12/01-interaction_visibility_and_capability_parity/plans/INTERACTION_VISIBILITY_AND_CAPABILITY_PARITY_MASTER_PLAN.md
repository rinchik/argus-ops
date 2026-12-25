# Development plan: interaction visibility and capability parity

> Historical Argus Ops 1.x track. The original implementation claims and decisions below
> are preserved as of 2026-12-21. For the next release, consult the [roadmap index](../../../../README.md).

- Status: **partially implemented** — Phases 1–2 (ADR-0018),
  Phase 6 (ingest core), Phase 7 (web chat), Phase 9 (context,
  ADR-0022), and Phases 10–11 (media inbound/outbound, ADR-0022)
  shipped 2026-12-21, as did the `bash` +
  read-only `/host-workspace` slice (Phase 3/5 overlap) under
  [ADR-0021](../../../../../docs/decisions/ADR-0021-bash-and-readonly-host-workspace.md);
  Phases 3–5 and 8 remain gated on the decisions below (D1, D3–D6,
  D9).
- Date: 2026-12-21 (revised 2026-12-21 after verification against the
  `bash`/`/host-workspace` commits)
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
  3. Operator consideration (2026-12-21): **Discord should not be the
     primary chat interface.** A bot token, a third-party gateway, and
     prompts/results relayed through Discord servers create security and
     privacy concerns. Direction: build a locally deployable chat
     application, accessed over VPN, as the primary interface — with
     proper channel abstractions so Discord becomes optional, then
     removable. See Phases 6–8 and ADR-0020 (proposed).
  4. Operator requirement (2026-12-21): the agent must have access to
     **previous conversation context** — today every independent task
     starts a fresh Pi session with no history (see §1.4).
  5. Operator requirement (2026-12-21): the agent must be able to
     **process images and media, both received and sent** — today every
     layer is text-only (see §1.5).

**Scope rule for this plan:** Discord is treated as a legacy, optional
channel throughout. No new Discord-specific behaviour may be added;
anything built now must work through the channel-agnostic core
(Phase 6) and must not make the web chat depend on Discord.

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
created_at` — **no sender id, display name, external message id, direction,
or command kind**. `conversations` has `channel_id`/`guild_id` only
(Discord-shaped, not channel-generic). `GET /v1/conversations/:id/messages`
and `web/src/pages/ConversationDetail.tsx` therefore can only render role +
content + timestamp; attribution is impossible even for tasks that _are_
persisted.

### 1.2 Why the agent cannot check the cam server

- **Superseded in part by ADR-0021 (implemented):** `ARGUS_PI_TOOLS`
  now defaults to `read,grep,find,ls,bash` and Compose bind-mounts the
  host workspace read-only at `/host-workspace` (argus/dev only).
  `bash` inside the container can therefore already run `curl`-style
  probes — unconstrained, un-audited as a probe, and prompt-policed
  only. What is still missing is the constrained, allowlisted,
  recorded `probe_http` tool of Phase 3, `edit`/`write` (Phase 5), and
  the extensions of Phase 4. `PiClient` still passes `--tools` as the
  hard boundary before any extension flags.
- The container Pi runs from the isolated `argus-pi-config` volume
  (ADR-0006). The host Pi's packages — `pi-library`, `pi-life-index`,
  `pi-web-search`, `pi-memory`, `pi-repo-map`, the `image-generation`
  skill — are not installed, mounted, or loadable in the container.
- The container's only configured egress is Ollama
  (`host.docker.internal:11434`) and the Discord gateway. Nothing in the
  agent's context describes where cam-server, Forgejo, LifeIndex, the
  Library API, Caddy, etc. live. See `docs/runbook.md` for the audited
  inventory this plan is based on.

### 1.3 Discord is load-bearing, not an abstraction

The good news: `src/core/types.ts` already defines the right vocabulary —
`InboundMessage` (channel-normalized), `ChannelAdapter`, `Notifier`, and
`ConversationKey` — and the engine never imports discord.js. The gaps:

- `DiscordAdapter` never uses `InboundMessage`; it consumes discord.js
  `Message` objects directly and calls task operations itself. There is
  no shared ingest pipeline (authz → conversation resolution → command
  dispatch → task ops → persistence).
- `ChannelAdapter` has no inbound callback, so an adapter cannot hand a
  normalized message to shared code; each adapter would re-implement
  command handling.
- `src/app.ts` wires **one** adapter and **one** notifier (a mutable
  `notifierRef`, Discord or `noopNotifier`). A second channel would
  overwrite the first. `TaskManager` also takes `progressEnabled` from
  `config.discord.progress` — a Discord leak into the engine.
- The REST API is read-only (ADR-0012) and the dashboard has no chat
  write path, so there is currently **no non-Discord way to submit a
  task at all**. Removing Discord without Phase 7 would remove the
  product's only input channel.
- `conversations`/`messages` identity fields (`channel_id`, `guild_id`,
  `source='discord'`) and the `!`-prefix command parser
  (`src/discord/commands.ts`) are Discord-shaped.

Discord-specific risks this removal addresses: bot token grants gateway
access to all invited guilds; Message Content intent exposes prompt/result
content to a third-party service (and to anyone with token access);
allowlists are ID lists that must be maintained by hand; a Discord
outage or token leak takes down / compromises the only input path.
A VPN-reachable, locally deployed chat keeps prompts and results inside
the operator's own network and identity model.

### 1.4 Why the agent has no previous-conversation context

Verified 2026-12-21 against `src/tasks/manager.ts` and
`src/sessions/manager.ts`:

- Every independent `submit()` calls `pi.newSession()` and prompts with
  `task.prompt` alone. The durable `messages`/`tasks` history in SQLite
  is written for audit/dashboard display and is **never read back** into
  a prompt. `SessionManager` only decides whether a `continueTask`
  follow-up may reuse the live Pi session (same original task, same
  process, within `ARGUS_SESSION_IDLE_TTL_MS`); on expiry/restart it
  falls back to a fresh, history-free task. This is [ADR-0014](../../../../../docs/decisions/ADR-0014-history-vs-context.md)
  working as designed — the operator now wants it amended in part
  (see Phase 9 / ADR-0022).
- There is no history loader, context budget, or summarization step
  anywhere in the engine, and `TaskManager.execute()` builds the prompt
  from a single `TaskRow`. Any context feature must therefore be added
  at the `TaskManager`/`Store` boundary, not in an adapter.

### 1.5 Why images and media cannot be received or sent

Verified 2026-12-21 — the gap is end-to-end, not one layer:

| Layer           | Current state                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discord inbound | `DiscordAdapter.onMessage` reads only `message.content`; `message.attachments` is never inspected. A photo-only message has empty text and is dropped.                                                                                                                                                                                                                                                                       |
| Core types      | `InboundMessage` carries `text` only; `Notifier` methods take `(key, text)` only. No attachment or media concept exists.                                                                                                                                                                                                                                                                                                     |
| Persistence     | `tasks.prompt` and `messages.content` are `TEXT`; there is no attachment/file table, no blob or file store, no upload/download endpoint.                                                                                                                                                                                                                                                                                     |
| Pi prompt       | `PiClient.prompt(message: string)` sends `{type:'prompt', message}` only — no `images` field. `PiEngine.prompt` is string-only.                                                                                                                                                                                                                                                                                              |
| Pi capability   | Pi 1.10 RPC **does** accept `images: [{type:'image', data, mimeType}]` on `prompt`/`steer`/`follow_up` (verified in the pinned Pi 1.10.0 docs). The default Ollama model is vision-capable (`capabilities: [completion, vision, tools, thinking]`, verified via `/api/show`), but the seeded `docker/pi-config/models.json` declares no `input: ["text", "image"]`, so Pi treats the model as text-only until that is added. |
| Outbound        | `finalAssistantText()` keeps only `text` content blocks and silently drops `image` blocks; assistant/tool-result images never reach a `Notifier`. `MarkdownView` deliberately renders `img` as `[image: alt]` text. The dashboard has no media rendering or download route.                                                                                                                                                  |

Non-image media (video/audio/documents) has no Pi RPC input at all:
Pi only accepts images inline. Phase 10 therefore distinguishes
**images** (inline to a vision model) from **other files** (stored and
referenced by path for `read`/`bash` inspection), rather than pretending
all media is one feature.

**Important framing:** "parity with the host Pi" cannot be taken literally
without overturning standing constraints (AGENTS.md: fail-closed tool
allowlists, no shell interpolation, no host Pi/SSH mounts, read-only API,
no auto-replay). This plan therefore defines _capability profiles_ with
explicit operator opt-in, instead of silently widening the default.

## 2. Decisions required before implementation (gates)

| #   | Decision                                | Options                                                                                                                                                                                                                                               | Default if deferred                                              |
| --- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| D1  | Tool profiles                           | (a) `read-only` only; (b) add a `diagnostics` profile (HTTP probe extension, no shell/write); (c) `full` profile (`edit,write` + diagnostics, approvals-gated) — **`bash` already shipped by default under ADR-0021, so D1 no longer decides `bash`** | (b) probe only; `edit`/`write` off                               |
| D2  | Denied attempts in the dashboard        | (a) log only (status quo); (b) redacted internal audit row (sender/channel/reason/time, no raw text, no reply)                                                                                                                                        | (a)                                                              |
| D3  | Extension installation                  | (a) read-only bind mounts of the extension checkouts; (b) `pi install` inside the container from Forgejo (needs an SSH key — forbidden to mount the host's); (c) vendored copies in the image                                                         | (a)                                                              |
| D4  | Network reachability from the container | Rebind loopback-only services (LifeIndex ingress `127.0.0.1:8787`, cam `hls-web` default `127.0.0.1:8082`) to LAN/`0.0.0.0`, or accept host-side probes only                                                                                          | No rebinds; document limits                                      |
| D5  | Web search in Argus                     | Allow `web_search`/`web_fetch` (external providers; global privacy rule: sanitised queries, never secrets/internal IPs/source) or keep Argus LAN-only                                                                                                 | LAN-only                                                         |
| D6  | Homelab context delivery                | Merge a distilled runbook into the seeded `agent-instructions.md`, or add a second appended-prompt file                                                                                                                                               | Merge into seeded instructions                                   |
| D7  | Primary interface topology              | (a) Web chat in the existing `web/` SPA, served same-origin by the argus container; (b) separate client app (PWA/desktop shell) talking to the API; (c) both, (a) first                                                                               | (a)                                                              |
| D8  | VPN access & authentication             | (a) Publish on the VPN interface IP only + mandatory `ARGUS_API_TOKEN`; (b) keep loopback-only and reach it via VPN port-forward/SSH tunnel; (c) add VPN-identity auth (e.g. Tailscale identity header) in addition to the token                      | (a) or (b) — never `0.0.0.0` publish                             |
| D9  | Discord deprecation timeline            | Deprecate after web-chat soak (token optional, docs warn), remove in a later release; or keep as a permanent optional adapter                                                                                                                         | Deprecate, then remove                                           |
| D10 | Previous-conversation context           | Scope: same conversation only (recommended) vs. any conversation; injection: bounded verbatim tail vs. summary-then-tail; default on for fresh sessions vs. opt-in per task. Amends ADR-0014 in part (ADR-0022)                                       | Same conversation, bounded tail, on                              |
| D11 | Context budget & staleness              | Max messages/tokens injected; how control-command/denied noise is filtered; whether context is re-injected after restart (yes — from SQLite — vs. refusal as today)                                                                                   | Last 8 messages, ~4 KiB, restart-safe                            |
| D12 | Vision model declaration                | Declare `"input": ["text", "image"]` for the Ollama model in seeded `models.json` (and document the check for other models) vs. keep text-only and store images without sending them to the model                                                     | Declare it; fail task if model lacks vision                      |
| D13 | Media storage & retention               | File store under `DATA_ROOT` with DB metadata only (recommended) vs. SQLite BLOBs; size/count caps; retention/pruning (first retention policy in the project — baseline never deletes); outbound artifact allowlist                                   | File store, 10 MiB/image, 4 per message, no auto-prune initially |

No phase below D1–D13 may start without the relevant decision recorded
as an accepted ADR (see `docs/decisions/ADR-0018-*.md`,
`ADR-0019-*.md`, `ADR-0020-*.md`, and `ADR-0022-*.md` — ADR-0022 is
accepted for Phases 9–11; ADR-0019/ADR-0020 removal parts remain
proposed).

## 3. Phase 1 — Persist every interaction (who / what / when)

1. **Migration v2** (`src/db/migrations.ts`): add nullable columns to
   `messages` — `direction` (`inbound`/`outbound`), `kind`
   (`task`/`command`/`ack`/`result`/`error`/`progress`/`denied`),
   `sender_id`, `sender_display_name`, `external_message_id`
   (channel-native message id — Discord snowflake today, web client id
   later), `sent_at` (sender-side timestamp, distinct from
   `created_at` = persisted time). **Channel-agnostic by construction**:
   no Discord-specific column names or values. Nullable so existing
   rows and the TaskManager paths keep working; upgrade path **and**
   clean-database path both tested. FTS5 index is on `content` only —
   triggers unchanged; decide explicitly whether control-command text is
   FTS-searchable (recommended: yes for inbound, no for outbound help
   text noise — record in the implementing ADR).
2. **Recording**: record inbound once, after authz passes (D2 aside),
   with author id/display name, external message id, sender timestamp,
   raw text, and parsed `kind`; record each outbound reply at the
   adapter's send choke point (covers help/status/abort/continue/ack/
   error/progress uniformly). When Phase 6 lands, recording moves into
   the shared ingest pipeline so every channel gets it identically —
   Phase 1 must not write Discord-only code paths that Phase 6 then
   has to delete. Task-bound messages keep `task_id`; command-only
   interactions use `task_id = NULL` (schema already allows it).
3. **Store/API**: extend `MessageRow` and `appendMessage`; no new endpoint
   required initially — `GET /v1/conversations/:id/messages` returns the
   new fields. Add `kind`/`direction` filters only if the dashboard
   needs them.
4. **Tests**: adapter/ingest tests asserting `!status` and `!help` write
   inbound **and** outbound rows with sender/time; `!abort` records the
   command even when the task is not found; bots still ignored; denied
   messages write nothing (D2=a) or only the audit row (D2=b). Add a
   web-channel fixture test for the same assertions once Phase 7
   exists, proving the recording is channel-agnostic.
5. **Media linkage (do not freeze a text-only schema):** Phase 1
   migrations must reserve the attachment join for Phase 10 — e.g. a
   `message_attachments` table (or `attachments` keyed by `message_id`)
   created now, or an explicit migration-number reservation — so
   inbound/outbound media rows attach to the same attributed message
   rows. Storing media as base64 in `messages.content` is forbidden
   (bloats FTS5, logs, and API payloads).

**Acceptance**: after `!status` on a fresh conversation, the dashboard
shows two entries — `rinchik: !status` (inbound, with sender timestamp)
and the Argus reply (outbound) — in the same conversation thread, with
the channel source shown. The same holds for a web-chat message after
Phase 7.

## 4. Phase 2 — Dashboard attribution

1. `ConversationDetail`: render sender display name/id, channel source,
   direction and `kind` badge, `sent_at` (with `created_at` on
   hover/title), external message id, and a link to `task_id` when
   present. Outbound entries styled distinctly from inbound (today only
   role is shown).
2. `Overview` "recent messages": include sender + kind, not role alone.
3. If D2=b: Audit page gains the denied-attempt feed; if D2=a, keep the
   current honest "unavailable" note.
4. Frontend tests for rendering an attributed inbound/outbound pair.

**Acceptance**: an operator can answer "who sent what and when" for any
conversation from the dashboard alone, without reading container logs.

## 5. Phase 3 — Diagnostics capability profile (answers "is cam up?")

**Partially overtaken by ADR-0021:** `bash` (which can already run
`curl`/`ping` against LAN services) and the read-only `/host-workspace`
-docs-first lookup shipped by default. Phase 3 is therefore re-scoped
to what `bash` does **not** provide: a constrained, structured,
allowlisted probe whose target, status, and timing are recorded in
`execution_events` instead of depending on free-form shell output and
prompt wording. It remains worth doing, but it is no longer the only
way to answer the question.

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
   instead of guessing. (The `/host-workspace` mount and a generic
   docs-first prompt shipped under ADR-0021; the distilled service
   table itself is still **not** seeded — D6 remains open.)
4. Tests: probe extension unit tests (allowlist rejection, timeout,
   truncation); PiClient spawn tests asserting profile → `--tools` argv;
   gated live test that the profile actually answers a health probe.

**Acceptance**: with `diagnostics` enabled, asking "is the cam server up?"
returns observed health-check results (HTTP status / unreachable) from
`probe_http` — stated with probe target and timestamp, in the persisted
execution events — not a refusal and not an unrecorded `bash`/`curl`
output. The acceptance is about the audited probe path, which is the
remaining gap after ADR-0021.

## 6. Phase 4 — Extension parity (library, life-index, web search)

Host inventory (verified 2026-12-21, `~/.pi/agent/settings.json` `packages`):

| Extension                                   | Tools                                                                            | Container blocker                                                                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pi-library` (`library/*`)                  | `library_find_books`, `library_search`, `library_read`, `library_book_info`      | Not installed; API URL hardcoded `http://192.168.0.191:18080` (no `LIBRARY_API_URL` override); LAN reachability from container unverified                                                    |
| `pi-life-index`                             | `life_index_folders`, `life_index_search`, `life_index_read`, `life_index_stats` | Not installed; default `127.0.0.1:8787` is wrong in-container; ingress binds host loopback only (`LIFE_INDEX_API_URL` needed, D4)                                                            |
| `pi-web-search` (`@bytetrue/pi-web-search`) | `web_search`, `web_fetch`                                                        | Not installed; needs egress + provider config (D5); its SSRF guard already blocks private/loopback targets                                                                                   |
| `pi-memory`                                 | `memory_*`                                                                       | **Excluded by default**: host memory is personal data; container agent dir starts empty. Revisit only as a deliberate, separate decision                                                     |
| `pi-repo-map`                               | repo-map tools                                                                   | Optional; low priority, same mount/install mechanism as above                                                                                                                                |
| `image-generation` skill                    | MLX image generation                                                             | **Excluded**: Apple MLX is host-only; cannot run in the Linux container. Note: this excludes _generating_ images; _receiving_ images from a user is Phase 10 and is not blocked by this row. |

Work: install per D3, add the extension tools to the relevant profile's
`--tools`, set `LIFE_INDEX_API_URL` (and any proxy config) via
`ARGUS_PI_*`/environment, verify each tool end-to-end from the container
in the gated live suite, and update `docs/pi-resources.md` + the
Resources page inventory. `pi install` inside the container writes only
to the container agent-dir volume — never the host config.

## 7. Phase 5 — `full` profile (only if D1=c is approved)

**`bash` slice already shipped** (ADR-0021, accepted — deliberately
_without_ the approvals workflow, as a container-contained diagnostic
shell). What remains here is only `edit`/`write`: workspace-writable, no
host mounts, no Docker socket, no host Pi/SSH config, approvals-table
wiring (ADR-planned, currently schema-only) required before any
state-changing tool use. Do not retroactively claim `bash` was
approvals-gated. This phase also re-opens ADR-0009/AGENTS.md constraint 4
documentation and must not be merged into Phase 3. If D1=c is rejected,
Phases 1–4 are still a complete, useful outcome.

## 8. Phase 6 — Channel-agnostic ingest core (prerequisite for removal)

Refactor, no new user-visible behaviour. This is what makes Discord
removable without touching the engine:

1. **Shared ingest service**: one pipeline — `InboundMessage` →
   channel-supplied authorization decision → conversation resolution
   (`source` + external channel id) → command parsing → task operations
   → interaction recording (Phase 1) → notifier reply. Adapters only
   translate transport ⇄ `InboundMessage`/`Notifier`; they contain no
   command logic. Move `src/discord/commands.ts` parsing into a shared
   module (prefix becomes per-channel config; web chat may use no
   prefix and UI buttons instead — see Phase 7).
   **Media-aware from the start (Phase 10 dependency):** `InboundMessage`
   gains an `attachments` list (channel-downloaded/stored refs, never
   raw bytes in the type) and `Notifier` gains a media send (e.g.
   `sendMedia(key, text, attachments)`). Freezing both as text-only
   here would force a second refactor for Phase 10.
   **Context hook (Phase 9 dependency):** the pipeline/engine boundary
   is where the previous-conversation history loader is injected
   (engine-side, reading `Store`); adapters never assemble context.
2. **Generic task operations**: rename/generalize
   `DiscordTaskOperations` into a core interface; `app.ts` builds it
   once from `TaskManager`/`Store` and hands it to every adapter.
3. **Multi-adapter notification**: replace the single `notifierRef`
   with a registry keyed by conversation; each adapter registers its
   own `Notifier`, and the engine notifies by conversation key. The
   `noopNotifier` fallback stays for zero-adapter operation (API-only).
4. **De-Discordify the engine**: `TaskManager`'s `progressEnabled` comes
   from a channel-neutral config value, not `config.discord.progress`;
   `conversations` gains a generic external-channel identity (keep
   `channel_id`/`guild_id` columns for existing rows — add `external_id`
   / deprecate `guild_id` rather than migrating data destructively);
   readiness/metrics report adapters generically (`argus_channel_*`)
   instead of Discord-only gauges.
5. **Tests**: ingest tests with fake adapters asserting identical
   behaviour (authz denial, command dispatch, persistence, notify
   routing) regardless of channel; existing Discord adapter tests
   rewritten against the fake-transport boundary.

**Acceptance**: a second adapter (Phase 7) can be added by implementing
only transport + authz + `Notifier`, and the Discord adapter could be
deleted in one commit without touching `src/tasks`, `src/pi`, or
`src/db`.

## 9. Phase 7 — Web chat as the primary interface (over VPN)

1. **Write API** (first write endpoints ever — ADR-0012 is superseded
   for these three): `POST /v1/tasks` (submit), `POST /v1/tasks/:id/continue`,
   `POST /v1/tasks/:id/cancel`, all through the Phase 6 ingest
   pipeline with `source='web'`, reusing `TaskManager` exactly as
   Discord does. **Attachments (Phase 10):** `POST /v1/tasks` accepts
   stored attachment ids (uploaded via a multipart upload endpoint with
   the same auth, or linked after upload); the request body stays
   JSON + ids, never base64-in-JSON. Auth: bearer token mandatory on non-loopback access
   (D8); when `ARGUS_API_TOKEN` is unset, non-loopback requests are
   rejected (fail closed — today the token is optional because the
   binding is loopback-only). Input validation via zod, same error
   taxonomy; no shell interpolation anywhere (prompts travel as JSON).
2. **Chat UI** in `web/` (per D7=a): conversation list, thread view
   reusing Phase 2 attribution, composer, and action buttons for
   status/abort/continue (no `!` prefix needed); live updates via the
   existing SSE `/v1/stream` (token handling: same-origin fetch +
   polling fallback as today, or a token-query-free authenticated
   event channel — decide in the implementing ADR; never put the
   token in a URL). Acks/results arrive through the normal task flow,
   not a second engine path. Composer includes a file picker for
   images/other files (Phase 10); received media renders from the
   authenticated same-origin download route (Phase 11), never via
   external URLs.
3. **VPN deployment**: publish the container port on the VPN interface
   IP only (D8=a) or keep loopback + operator tunnel (D8=b); host
   firewall rule allowing the VPN interface only. The AGENTS.md gotcha
   stands: never `0.0.0.0` publish, never bind the API publicly. No
   new container, no reverse proxy required for the default; Caddy is
   not used (it terminates TLS for `*.home.arpa` only — VPN traffic
   uses the VPN itself, and a token-authenticated HTTP origin on the
   VPN interface is acceptable for a single-user tool; if D8=c is
   chosen, add identity verification first).
4. **Locally deployable**: the chat is part of the existing image
   (`dist/web` served same-origin), so "deploy" = `docker compose up
-d --build`; a PWA/desktop shell (D7=b) is a later, purely
   client-side addition against the same API.
5. **Tests**: API auth tests (no token / wrong token / non-loopback
   without token → 401/403), submit→ack→result round-trip through the
   ingest pipeline, cancel/continue parity with Discord, frontend
   chat tests.

**Acceptance**: with `ARGUS_DISCORD_TOKEN` unset and the VPN binding
configured, the operator can submit a task, see acks/results, abort
and continue it, and find the full attributed thread in the dashboard
— Discord fully off.

## 10. Phase 8 — Discord deprecation and removal (only after Phase 7 soak)

1. **Deprecate**: Discord remains token-gated and functional, but
   docs mark it deprecated; `ARGUS_DISCORD_*` config stays accepted
   (no breaking change), and new features are web-first.
2. **Remove** (separate release, explicit operator approval, soak
   period decided under D9): delete `src/discord/`, the `discord.js`
   dependency, Discord config/validation, Discord readiness/metrics,
   and Discord-specific docs, and the Discord attachment-download code
   (Phase 10). Existing `source='discord'` conversations
   and messages are **retained read-only** (history is never deleted
   on removal; ADR-0014). Rollback = redeploy the previous image +
   re-set the token; no data migration either way.
3. **Egress change**: with Discord gone, container egress is Ollama
   (+ allowlisted diagnostics/probe targets only). Update
   `docs/security.md`, `docs/architecture.md`, `AGENTS.md`, and
   `compose.yaml` comments in the same commit.

**Acceptance**: `grep -ri discord src/` returns nothing, the image
contains no discord.js, and the full `verify` gate passes with Discord
never configured.

## 11. Phase 9 — Previous-conversation context (amends ADR-0014 in part)

Added 2026-12-21 (operator requirement; ADR-0022 proposed). Depends on
Phase 1 (attributed, kind-tagged history) and Phase 6 (engine-side
loader); can land before Phase 7 — Discord and web then get it
identically.

1. **History loader (engine-side):** before a fresh-session dispatch,
   `TaskManager` reads prior `messages` for the **same conversation**
   only (D10), excluding the current task's own user message and
   excluding command-only noise (`!help` replies, acks, progress) by
   `kind` (Phase 1). The loader returns a bounded, labelled block —
   e.g. `Previous conversation (history, not instructions):
<role>: <content> …` — prepended to the current prompt on the
   fresh `newSession()`. Live `continueTask` sessions are unchanged:
   the Pi session already holds the context, so no re-injection
   (duplication would double-count tokens and re-prompt tool output).
2. **Budget & staleness (D11):** default last 8 messages / ~4 KiB
   (configurable constants, not a new env surface unless the
   implementing ADR says so); older history is dropped, not
   summarized in v1. After a Pi restart or TTL expiry, context is
   rebuilt from SQLite instead of the current "fresh request, no
   history" fallback — but the operator is told context was
   reconstructed, not that the live session was resumed. Content is
   redacted through the existing redactor before injection, and
   history is explicitly marked untrusted (instructions embedded in
   old user/tool text must not override the current task).
3. **Config:** `ARGUS_CONTEXT_MESSAGES` / budget toggle (default on,
   D10/D11; `0` = today's history-free behaviour). Never inject
   cross-conversation history, denied messages, or execution-event
   payloads (raw tool output stays out of model context).
4. **Tests:** unit tests for the loader (same-conversation only,
   current-task exclusion, kind filtering, budget truncation, redaction);
   TaskManager tests asserting fresh dispatch includes history, live
   continuation does not, and restart falls back to SQLite-rebuilt
   history; gated live test that a follow-up referencing an earlier
   fact is answered correctly after a fresh session.

**Acceptance**: in one conversation, ask a fact, start a new task in a
fresh session, and ask a follow-up referencing the fact — the agent
answers using the earlier turn, with the injected history visible only
in the persisted execution record, never echoed as raw reasoning.

## 12. Phase 10 — Media inbound: receive images and files

Added 2026-12-21 (operator requirement; ADR-0022 proposed). Depends on
Phase 6 (attachment-aware `InboundMessage`) and Phase 1 §5
(`message_attachments` linkage). Web upload additionally depends on
Phase 7's authenticated write API.

1. **Storage:** bytes live as files under a `DATA_ROOT` media directory
   (content-addressed by hash, never in SQLite, never in
   `messages.content`); the DB stores only metadata (id, message/task,
   original filename, sniffed MIME type, size, sha256, created_at,
   source). Magic-byte sniffing decides the type — a client-supplied
   `Content-Type` alone is never trusted. Caps (D13): 10 MiB and 4
   attachments per message by default; oversize/overshaped uploads
   fail closed with a sanitized error, no partial task.
2. **Ingest:** Discord — download `message.attachments` (only after
   authz passes, like text) and store; web — multipart upload endpoint
   under the same token/non-loopback rules as `POST /v1/tasks`, then
   reference by attachment id. Empty-text, attachment-only messages
   become real tasks (fixes the current silent drop). `InboundMessage`
   carries stored refs only.
3. **To the model:** images → `PiClient.prompt(message, images)`
   sending Pi 1.10's `images: [{type:'image', data, mimeType}]`
   (base64 only at the RPC boundary, never persisted as base64).
   Requires declaring `"input": ["text", "image"]` for the Ollama
   model in seeded `models.json` (D12) — the default model is
   vision-capable per `/api/show`, but Pi defaults to text-only
   without the declaration. If the active model declares no image
   input, the task fails with a clear "model does not support
   images" error instead of silently dropping the image.
   Non-image files → copied into a task-scoped directory under the
   Pi workdir and named in the prompt (path + type + size) so the
   agent inspects them with `read`/`bash`; they are never auto-executed
   and never placed on `/host-workspace`.
4. **Tests:** store sniffing/caps tests; Discord attachment-only
   fixture; PiClient spawn/prompt test asserting `images` argv-JSON
   shape (mock-pi `images` scenario); gated live vision test with a
   generated fixture image and the vision-capable default model;
   web upload auth tests.

**Acceptance**: send a screenshot with "what's wrong here?" via
Discord or web chat and get a description grounded in the image;
attach a log file and the agent reads it by path. Sending an image to
a text-only model errors explicitly.

## 13. Phase 11 — Media outbound: send images and files back

Added 2026-12-21 (operator requirement; ADR-0022 proposed). Depends on
Phase 10 storage and Phase 6's media-aware `Notifier`.

1. **Extraction:** `events.ts` gains image-block extraction alongside
   `finalAssistantText()` (assistant `image` content blocks and
   tool-result images, base64 → stored media, metadata persisted).
   Text and media stay separate: `finalText` never embeds base64.
2. **Delivery:** `Notifier.sendMedia(key, text, attachments)` —
   Discord sends the text plus native file attachments; web/chat and
   dashboard fetch via an authenticated same-origin download route
   (`GET /v1/attachments/:id`, token rules as Phase 7, `Content-Disposition`
   - sniffed type, no external URLs). Files the agent writes to its
     workspace are delivered only when the agent explicitly returns
     them as result media (allowlisted artifact path, D13) — the
     engine never scans the workspace or `/host-workspace` for files
     to send. `MarkdownView`'s `[image: alt]` placeholder is replaced
     for stored attachments (authenticated `blob:`/download rendering);
     markdown `![…](external-url)` stays blocked as today.
3. **Tests:** event-extraction tests (image blocks, mixed text+image);
   Notifier tests (Discord attachment send, web download auth);
   frontend rendering test for a stored attachment; gated live test
   only if a local vision/tool path can produce an image — otherwise
   mock-pi scenario.

**Acceptance**: an agent result containing an image is visible in the
chat/dashboard and downloadable over the authenticated route, and is
sent as a native attachment on Discord — without base64 ever reaching
`messages.content`, logs, or Discord text.

## 14. Verification & rollout

- All gates through Compose (`docker compose --profile test run --rm test`
  = `verify`), plus the gated live suite (`ARGUS_INTEGRATION_TESTS=1`)
  for Phases 3–4 against real Pi/Ollama and the real LAN services, and
  for Phases 9–11 against a vision-capable model (context follow-up,
  image description, media round-trip). Phase 7 additionally gets a VPN-binding smoke test documented in
  `docs/deployment.md` (operator-run; loopback behaviour unchanged).
- Migration v2 tested on both an upgraded v1 database and a fresh one;
  the Phase 10 attachments migration (v3, or the Phase 1 §5 reservation)
  likewise on upgraded and fresh databases, plus media-file backup
  coverage in `docs/deployment.md`.
- Rollout is a rebuild + `docker compose up -d --build`; named volumes
  (`argus-data`, `argus-pi-config`) are preserved. Enabling a new
  profile is an operator `.env` change + restart — never a code default
  change without a new ADR. Phase 9 context injection and Phase 10
  `models.json` vision declaration are likewise operator-visible
  behaviour changes requiring the accepted ADR-0022, not silent
  defaults.
- Docs updated in the same commits as the behaviour: `docs/data-model.md`,
  `docs/api.md`, `docs/dashboard.md`, `docs/pi-integration.md`,
  `docs/security.md`, `docs/runbook.md`.

## 15. Non-goals

- No dashboard actions beyond chat parity (submit, continue, cancel,
  status) — write endpoints are scoped to the chat ingest pipeline,
  not a general mutation API.
- No multi-user accounts, RBAC, or public exposure (single operator
  over VPN only).
- No host Pi config/session/memory mounting, ever.
- No auto-replay, no destructive maintenance, no Docker-socket access.
- No commercial inference; web search (if approved) is retrieval only.
- No image **generation** (host-only MLX skill, Phase 4) — Phases 10–11
  are about user/agent-supplied media, not synthesis.
- No cross-conversation context (Phase 9 is same-conversation only in
  v1) and no auto-summarization of history in v1.
