# REST API (v1)

Read-only operational surface. Versioned under `/v1`, implemented in
`src/api/server.ts` (Fastify). The baseline intentionally has **no write
endpoints** — task submission happens through the Discord adapter
([ADR-0012](decisions/ADR-0012-readonly-rest-api.md)). No frontend is part
of this baseline.

## Access control

- The service binds to `ARGUS_API_HOST` (loopback by default; inside the
  container the image binds `0.0.0.0` while the compose publish keeps host
  exposure on `127.0.0.1`).
- When `ARGUS_API_TOKEN` is set, every endpoint **except** `/v1/health`
  requires `Authorization: Bearer <token>`; otherwise `401` with
  `{"error":{"code":"unauthorized",...}}`.
- Without a token, the loopback-only binding is the access control. Do not
  publish the port beyond loopback without setting a token.

## Conventions

- All inputs are validated with zod. Invalid query parameters produce
  `400` with `{"error":{"code":"invalid_query","message":"..."}}`.
- Pagination: `limit` (1–200, default 50) and `offset` (≥0, default 0).
  Responses include `total`, `limit`, `offset` alongside `items`.
- Timestamps are ISO-8601 strings. IDs are UUIDs.
- Errors always use the shape `{"error":{"code":"<snake_case>","message":"..."}}`
  with codes `invalid_query`, `invalid_id`, `unauthorized`, `not_found`,
  `internal_error`.
- Request bodies are limited to 1 MiB (no write endpoints use bodies in the
  baseline).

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

List tasks. Query: `status` (one of the six lifecycle states), `limit`,
`offset`.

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
`ARGUS_REDACT_SECRETS=true`). `404` when the task or execution is unknown.

### `GET /v1/conversations`

List conversations (newest activity first). Query: `limit`, `offset`.

### `GET /v1/conversations/:id/messages`

Message history, newest first. Query: `limit`, `offset`, `q` (search,
≤500 chars).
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
