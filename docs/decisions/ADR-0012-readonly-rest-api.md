# ADR-0012: Read-only versioned REST API; no frontend in the baseline

- Status: accepted
- Date: 2026-12-20

## Context

The brief requires a minimal versioned REST API (health, readiness, task
list/detail, conversation list/history, execution event history) with input
validation, consistent errors, pagination, access control, and documentation,
and explicitly no frontend dashboard.

## Decision

- Fastify server on `/v1/*`, read-only (no write endpoints in the baseline;
  task submission happens through the Discord adapter).
- Every endpoint validates input with zod and returns a consistent error
  body `{ error: { code, message } }` with appropriate status codes
  (400/401/404/500/503).
- Pagination via `limit`/`offset` (limit capped at 200); task status filters
  are validated against the state machine.
- Access control: when `ARGUS_API_TOKEN` is set, every route except
  `/v1/health` requires `Authorization: Bearer <token>`. Without a token the
  control is the loopback-only publish binding.
- `/v1/metrics` exposes Prometheus text format for operational monitoring.
- Task rows are projected through an explicit `publicTask` field list so no
  internal column can leak by accident.

## Consequences

- The API surface is small enough to audit completely (docs/api.md).
- Adding write endpoints (e.g. task submission over REST) requires an
  authorization design first — tracked in docs/roadmap.md.
