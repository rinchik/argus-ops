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
  3. Operator consideration (2026-12-21): **Discord should not be the
     primary chat interface.** A bot token, a third-party gateway, and
     prompts/results relayed through Discord servers create security and
     privacy concerns. Direction: build a locally deployable chat
     application, accessed over VPN, as the primary interface — with
     proper channel abstractions so Discord becomes optional, then
     removable. See Phases 6–8 and ADR-0020 (proposed).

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

**Important framing:** "parity with the host Pi" cannot be taken literally
without overturning standing constraints (AGENTS.md: fail-closed tool
allowlists, no shell interpolation, no host Pi/SSH mounts, read-only API,
no auto-replay). This plan therefore defines _capability profiles_ with
explicit operator opt-in, instead of silently widening the default.

## 2. Decisions required before implementation (gates)

| #   | Decision                                | Options                                                                                                                                                                                                                          | Default if deferred                  |
| --- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| D1  | Tool profiles                           | (a) `read-only` only (status quo); (b) add a `diagnostics` profile (HTTP probe extension, no shell/write); (c) add a `full` profile (`bash,edit,write` + diagnostics, approvals-gated for state changes)                         | (a)                                  |
| D2  | Denied attempts in the dashboard        | (a) log only (status quo); (b) redacted internal audit row (sender/channel/reason/time, no raw text, no reply)                                                                                                                   | (a)                                  |
| D3  | Extension installation                  | (a) read-only bind mounts of the extension checkouts; (b) `pi install` inside the container from Forgejo (needs an SSH key — forbidden to mount the host's); (c) vendored copies in the image                                    | (a)                                  |
| D4  | Network reachability from the container | Rebind loopback-only services (LifeIndex ingress `127.0.0.1:8787`, cam `hls-web` default `127.0.0.1:8082`) to LAN/`0.0.0.0`, or accept host-side probes only                                                                     | No rebinds; document limits          |
| D5  | Web search in Argus                     | Allow `web_search`/`web_fetch` (external providers; global privacy rule: sanitised queries, never secrets/internal IPs/source) or keep Argus LAN-only                                                                            | LAN-only                             |
| D6  | Homelab context delivery                | Merge a distilled runbook into the seeded `agent-instructions.md`, or add a second appended-prompt file                                                                                                                          | Merge into seeded instructions       |
| D7  | Primary interface topology              | (a) Web chat in the existing `web/` SPA, served same-origin by the argus container; (b) separate client app (PWA/desktop shell) talking to the API; (c) both, (a) first                                                          | (a)                                  |
| D8  | VPN access & authentication             | (a) Publish on the VPN interface IP only + mandatory `ARGUS_API_TOKEN`; (b) keep loopback-only and reach it via VPN port-forward/SSH tunnel; (c) add VPN-identity auth (e.g. Tailscale identity header) in addition to the token | (a) or (b) — never `0.0.0.0` publish |
| D9  | Discord deprecation timeline            | Deprecate after web-chat soak (token optional, docs warn), remove in a later release; or keep as a permanent optional adapter                                                                                                    | Deprecate, then remove               |

No phase below D1–D9 may start without the relevant decision recorded
as an accepted ADR (see `docs/decisions/ADR-0018-*.md`,
`ADR-0019-*.md`, and `ADR-0020-*.md`, all **proposed**).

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
   Discord does. Auth: bearer token mandatory on non-loopback access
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
   not a second engine path.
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
   and Discord-specific docs. Existing `source='discord'` conversations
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

## 11. Verification & rollout

- All gates through Compose (`docker compose --profile test run --rm test`
  = `verify`), plus the gated live suite (`ARGUS_INTEGRATION_TESTS=1`)
  for Phases 3–4 against real Pi/Ollama and the real LAN services.
  Phase 7 additionally gets a VPN-binding smoke test documented in
  `docs/deployment.md` (operator-run; loopback behaviour unchanged).
- Migration v2 tested on both an upgraded v1 database and a fresh one.
- Rollout is a rebuild + `docker compose up -d --build`; named volumes
  (`argus-data`, `argus-pi-config`) are preserved. Enabling a new
  profile is an operator `.env` change + restart — never a code default
  change without a new ADR.
- Docs updated in the same commits as the behaviour: `docs/data-model.md`,
  `docs/api.md`, `docs/dashboard.md`, `docs/pi-integration.md`,
  `docs/security.md`, `docs/runbook.md`.

## 12. Non-goals

- No dashboard actions beyond chat parity (submit, continue, cancel,
  status) — write endpoints are scoped to the chat ingest pipeline,
  not a general mutation API.
- No multi-user accounts, RBAC, or public exposure (single operator
  over VPN only).
- No host Pi config/session/memory mounting, ever.
- No auto-replay, no destructive maintenance, no Docker-socket access.
- No commercial inference; web search (if approved) is retrieval only.
