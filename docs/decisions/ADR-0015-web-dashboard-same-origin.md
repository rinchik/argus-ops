# ADR-0015: Web dashboard served same-origin from the existing container

- Status: accepted
- Date: 2026-12-21

## Context

The dashboard must give complete visibility into conversations, executions,
and audit history without a separate production frontend container, host
tooling, or a login (single-user, loopback-only, Mac mini deployment).

## Decision

- React + TypeScript + Vite in `web/`, built in a dedicated Docker stage
  and copied into the runtime image as `dist/web`; Fastify serves static
  assets and SPA fallback from the same origin as `/v1`.
- Dashboard is strictly read-only: only `GET /v1/*` endpoints. No write
  paths, no task submission/cancellation from the UI.
- Live updates via `GET /v1/stream` SSE snapshots (2 s) with polling
  fallback — no new infrastructure.
- No authentication UI: loopback binding + Host-header allowlist (421 for
  other hosts) + strict CSP/no-CORS headers. Optional `ARGUS_API_TOKEN`
  is retained, disabled by default.
- History is rendered from SQLite only; browsing never injects content
  into Pi sessions (ADR-0014). Model output and tool results are kept
  visually and structurally distinct everywhere.

## Consequences

- One `docker compose up -d --build` deploys everything; dashboard is
  immediately usable at http://127.0.0.1:8090.
- Frontend gates (typecheck, lint, tests, build) run through Compose as
  part of `npm run verify`.
- Write actions (approvals, task submission) remain future work requiring
  an authorization design (ADR-0012 still applies to write endpoints).
