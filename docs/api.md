# REST API (v1)

Operational surface with three web-chat write endpoints (Phase 7,
[ADR-0020](decisions/ADR-0020-web-chat-vpn-primary-discord-optional.md)).
Versioned under `/v1`, implemented in `src/api/server.ts` (Fastify).
All other endpoints are read-only — task submission through Discord
([ADR-0012](decisions/ADR-0012-readonly-rest-api.md), superseded for
the three write endpoints only) or through `POST /v1/tasks` below.
The React dashboard
([dashboard.md](dashboard.md), [ADR-0015](decisions/ADR-0015-web-dashboard-same-origin.md))
is served same-origin from the same container (`GET /`, static assets,
SPA fallback) and calls `GET /v1/*` plus the three write endpoints.

## Access control

- The service binds `0.0.0.0:8090` inside the container (a constant);
  the compose publish exposes it on one host interface only
  (`ARGUS_API_BIND`, `127.0.0.1` by default — [ADR-0023](decisions/ADR-0023-lan-single-interface-publish.md)).
- **DNS-rebinding guard**: the `Host` header must be a loopback name
  (`localhost`, `127.0.0.1`, `::1`) or listed in
  `ARGUS_API_ALLOWED_HOSTS`; otherwise `421 forbidden_host`.
- **Security headers** on every response (CSP `default-src 'self'`,
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, referrer /
  permissions policies). **No CORS headers** are emitted — the dashboard
  is same-origin.
- When `ARGUS_API_TOKEN` is set, every endpoint **except** `/v1/health`
  requires `Authorization: Bearer <token>`; otherwise `401` with
  `{"error":{"code":"unauthorized",...}}`.
- Non-loopback requests (by socket address) are rejected `401` when
  no token is configured — fail closed (D8). Publishing on a VPN
  interface IP therefore requires `ARGUS_API_TOKEN`; the token is
  never accepted in a URL (SSE is not used for write flows).
- Without a token, loopback access is open by design (single-operator
  local use). Do not publish the port beyond loopback without a token.

## Conventions

- All inputs are validated with zod. Invalid query parameters produce
  `400` with `{"error":{"code":"invalid_query","message":"..."}}`.
- Pagination: `limit` (1–200, default 50) and `offset` (≥0, default 0).
  Responses include `total`, `limit`, `offset` alongside `items`.
- Timestamps are ISO-8601 strings. IDs are UUIDs.
- Errors always use the shape `{"error":{"code":"<snake_case>","message":"..."}}`
  with codes `invalid_query`, `invalid_id`, `unauthorized`, `not_found`,
  `internal_error`.
- Request bodies are limited to 1 MiB; write endpoints validate with
  zod and return `400 invalid_body` on bad input.

## Write endpoints (web chat)

These go through the shared ingest pipeline (`src/ingest/service.ts`)
with `source='web'`; Discord and web chat share task operations.
`POST /v1/tasks` accepts `{prompt?, conversationId?, attachmentIds?}`
(prompt 1–8000 chars, or at least one attachment id):
`201 {task, conversation_id}` for a new task, `200 {conversation_id,
reply}` for command text (`!status`, `!help`, `!abort <id>`), `422
rejected` when the engine refuses. `POST /v1/tasks/:id/continue`
accepts `{prompt}` (`201`/`422`), `POST /v1/tasks/:id/cancel` takes
no body (`200 {ok, task_id}` / `409 not_cancellable`). Unconfigured
write endpoints (no ingest injected) return `503`. All require the
same auth as reads. No shell interpolation anywhere: prompts travel
as JSON records.

### Attachments (Phases 10–11)

`POST /v1/attachments` stores raw file bytes (`Content-Type:
application/octet-stream`, filename in the `x-filename` header — no
multipart plugin). The type is sniffed from magic bytes, never the
client-supplied type; caps are 10 MiB and 4 per message. Returns
`201 {attachment: {id, filename, mimeType, sizeBytes, sha256}}`;
invalid input returns `400`. `POST /v1/tasks` then references ids via
`attachmentIds` (unknown ids → `400`). `GET /v1/attachments/:id`
serves the stored bytes with the sniffed type and a sanitized
`Content-Disposition: attachment` header (`404` when unknown).
`GET /v1/conversations/:id/messages` items include an `attachments`
array of metadata. All attachment routes require the same auth as
reads (bearer token / loopback fail-closed).

## Endpoints

### `GET /v1/health`

Liveness. Always unauthenticated.

```json
{ "status": "ok", "uptime_seconds": 42 }
```

### `GET /v1/ready`

Readiness. `200` when ready, `503` otherwise.

```json
{
  "ready": true,
  "checks": { "database": "ok", "pi": "running", "discord": "connected" }
}
```

`checks.discord` is one of `disabled` (no token configured — does not block
readiness), `starting`, `connected`, `error`, `stopped`. Readiness requires
database `ok`, Pi `running`, and Discord `disabled` or `connected`.

### `GET /v1/tasks`

List tasks. Query: `status` (one of the six lifecycle states), `q`
(prompt substring), `conversationId`, `from`, `to`, `limit`, `offset`.

```json
{
  "items": [{ "id": "...", "status": "completed", "prompt": "...", "...": "..." }],
  "total": 17,
  "limit": 50,
  "offset": 0
}
```

Items are the `publicTask` projection (explicit field list): `id`,
`conversation_id`, `source`, `status`, `prompt`, `result`, `error`,
`pi_session_id`, `model`, `follow_up_count`, `created_at`, `started_at`,
`finished_at`, `duration_ms`, `input_tokens`, `output_tokens`,
`cache_read_tokens`, `cache_write_tokens`.

### `GET /v1/tasks/:id`

Task detail: the public task projection plus `executions` (dispatch
attempts with status, duration, usage, error) and `status_history` (every
transition with `from_status`, `to_status`, `reason`, `at`). `400` for a
non-UUID id, `404` when unknown.

### `GET /v1/tasks/:id/events`

Execution event history. Query: `executionId` (default: the most recent
execution), `afterSeq` (resume after a sequence number), `limit`, `offset`.

```json
{
  "execution_id": "...",
  "items": [
    {
      "id": 1,
      "seq": 0,
      "event_type": "message_update",
      "payload": { "...": "..." },
      "created_at": "..."
    }
  ],
  "total": 128,
  "limit": 50,
  "offset": 0
}
```

`payload` is the structured Pi session event (redacted when
secret redaction is always on). `404` when the task or execution is unknown.

### `GET /v1/conversations`

List conversations (newest activity first) with task/message counts.
Query: `q` (full-text search over message content), `from`, `to`
(last-activity range), `limit`, `offset`.

### `GET /v1/conversations/:id/messages`

Message history, newest first. Query: `limit`, `offset`, `q` (search,
≤500 chars), `from`, `to`, `kind` (see
[ADR-0018](decisions/ADR-0018-record-every-channel-interaction.md)),
`direction` (`inbound`/`outbound`). Rows carry attribution fields
(`direction`, `kind`, `sender_id`, `sender_display_name`,
`external_message_id`, `sent_at`); pre-v2 rows have null sender fields
and `sent_at`.
Search uses FTS5 `MATCH` when the index exists and falls back to
case-insensitive `LIKE` otherwise (see
[ADR-0003](decisions/ADR-0003-fts5-graceful-degradation.md)). Search terms
are quoted into safe FTS5 phrases; malformed FTS syntax cannot cause errors.

### `GET /v1/metrics`

Prometheus text exposition (v0.0.4). Metrics:

| Metric                                            | Type    | Labels   |
| ------------------------------------------------- | ------- | -------- |
| `argus_uptime_seconds`                            | gauge   | —        |
| `argus_messages_total`                            | counter | `source` |
| `argus_tasks_total`                               | counter | `status` |
| `argus_discord_connected`                         | gauge   | —        |
| `argus_queue_depth`                               | gauge   | —        |
| `argus_running_tasks`                             | gauge   | —        |
| `argus_pi_process_running`                        | gauge   | —        |
| `argus_execution_duration_seconds_count` / `_sum` | counter | `status` |

### `GET /v1/overview`

Dashboard aggregates computed from persisted rows: task/execution counts
by status, active tasks, token totals (null when no usage recorded),
average finished-execution duration, recent tasks/messages, service
checks, Pi provider/model/tools, and a best-effort Ollama probe
(`available`, `models`, `error` — unavailable is a value, not a 500).

### `GET /v1/executions`

Execution explorer list. Query: `status`, `model`, `taskId`,
`conversationId`, `from`, `to`, `limit`, `offset`. Items include the
parent task's `conversation_id`, `prompt`, and `source`.

### `GET /v1/executions/:id`

Execution + parent task (public projection) + conversation, recorded
event count, status history, approvals.

### `GET /v1/executions/:id/events`

Execution events directly by execution id. Query: `afterSeq`, `eventType`,
`limit`, `offset`.

### `GET /v1/audit`

Unified audit feed over `task_status_history`, `execution_events`, and
`approvals`. Query: `kind` (`transition` | `tool` | `execution` | `model`
| `approval`), `eventType`, `status`, `model`, `taskId`,
`conversationId`, `from`/`to` (date or ISO). Each entry carries `origin`:
`tool` only for `tool_execution_*` (actual tool execution), `model` for
assistant text/reasoning streams, `system` otherwise. Response includes
`authorization_events_available: false` — authorization denials are not
persisted, so none are fabricated.

### `GET /v1/approvals`

All approvals, newest first (limit 200).

### `GET /v1/analytics?days=30`

Daily buckets (executions, completed/failed, input/output tokens, average
duration), tasks by status, usage by model, tool frequency (starts/ends/
errors/average duration), duration percentiles, success rate, and an
`unavailable` list for metrics with no recorded data.

### `GET /v1/resources`

Read-only Pi resource inventory (skills, extensions, prompt templates,
packages, settings summary, diagnostics, counts) plus best-effort live
`get_commands` / `get_available_models` / `get_state` diagnostics when Pi
is running. Never reads `auth.json`, sessions, or memory. See
[pi-resources.md](pi-resources.md).

### `GET /v1/stream`

Server-Sent Events: a `snapshot` event every 2 s with service checks,
task counts by status, and active task ids. Same authentication as other
`/v1` routes (clients fall back to polling when a token is configured).

### Static dashboard

`GET /` and other non-`/v1` paths serve the built dashboard from
`dist/web` (path-traversal safe, SPA fallback to `index.html`).

## Examples

```sh
# liveness (no auth needed)
curl http://127.0.0.1:8090/v1/health

# readiness + recent failed tasks
curl http://127.0.0.1:8090/v1/ready
curl "http://127.0.0.1:8090/v1/tasks?status=failed&limit=10"

# with a token
curl -H "Authorization: Bearer $ARGUS_API_TOKEN" \
  "http://127.0.0.1:8090/v1/tasks/<uuid>/events?afterSeq=10"

# search message history
curl "http://127.0.0.1:8090/v1/conversations/<uuid>/messages?q=disk+usage"
```
