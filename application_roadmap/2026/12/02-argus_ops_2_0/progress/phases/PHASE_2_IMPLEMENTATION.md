# Phase 2 · Private authenticated control plane

[Master plan](../../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) · [Task cards](../../backlog/PHASE_02_TASKS.md) · [Progress index](README.md)

**Status:** in progress. 02.1 done; next card 02.2.

- Prerequisite: Phase 1 complete.
- First card: 02.1.
- Validation: pending the card-specific checks and full verification gate.
- Deviations or blockers: none recorded; do not infer implementation or parity from the plan.

## Task completion records

Use the format in [Start here](../../backlog/START_HERE.md#3-validate-document-commit). Record actual
changed paths, acceptance, tests, risks, commit, and next card as each task finishes. Add only redacted
evidence. Mark the phase complete only after its exit conditions and all applicable tests pass.

## Task completion records

### Task: 02.1 — Configuration and secure identity storage

State: done

Files changed:

- `src/config/index.ts` (ARGUS_AUTH_MODE / ARGUS_WEB_SESSION_SECRET,
  fail-closed v2 cross-field rules)
- `src/db/migrations.ts` (v3 auth-identity: owner_credentials,
  browser_sessions, auth_audit)
- `src/db/store.ts` (hash-only credential/session/audit methods)
- `src/api/auth/password.ts`, `src/api/auth/sessions.ts`
  (scrypt + token hashing, Node built-ins only)
- `src/auth-bootstrap.ts`, `package.json` (auth:bootstrap script)
- `.env.example`, `docs/configuration.md`,
  `docs/decisions/ADR-0028-web-auth-identity-storage.md`
- `test/config.test.ts`, `test/db.test.ts`, `test/auth-store.test.ts`

Acceptance: v2 without/short secret fails explicitly; v2 secret
must differ from the API token; old (v2) databases upgrade to v3
and fresh databases get v3; auth records store hashes only.

Tests: focused auth/config/db tests 43 passed; full
./scripts/verify.sh exit 0 (backend 219 passed / 6 skipped,
web 42 passed).

Security: Node built-in crypto only; raw passwords/tokens never
stored or logged; bootstrap reads stdin only.

Commit: 02.1 auth identity commit (this chunk).

Next: 02.2 — Login/session/CSRF.

### Task: 02.2 — Login/session/CSRF

State: done

Files changed:

- `src/api/auth/session-auth.ts` (cookie parsing, HMAC CSRF,
  session issue/validate)
- `src/api/server.ts` (v2 guard in onRequest, login/logout/status
  routes, login rate limit + origin check)
- `src/app.ts` (pass auth config in v2 mode)
- `web/src/api/client.ts` (cookie credentials, in-memory CSRF,
  sessionStatus/login/logout; legacy bearer preserved)
- `web/src/pages/Login.tsx`, `web/src/App.tsx` (login gate in
  v2 only)
- `test/auth-api.test.ts`, `web/src/pages/Login.test.tsx`

Acceptance: login issues httpOnly SameSite=Lax cookie; protected
reads require a session; mutations require the session-bound
CSRF token; logout revokes; wrong password and cross-origin
login rejected; rate limit returns 429 after 5 attempts.

Tests: auth-api.test.ts 4/4, Login.test.tsx 2/2; full
./scripts/verify.sh exit 0 (backend 228 passed / 6 skipped,
web 44 passed).

Security: raw tokens never stored; CSRF is session-bound HMAC;
login rate-limited; no localStorage credential storage.

Commit: 02.2 login/session/CSRF commit (this chunk).

Next: 02.3 — Guard every route and stream.

### Task: 02.3 — Guard every route and stream

State: done

Files changed:

- `test/auth-guard.test.ts` (route inventory)

Acceptance: every /v1 read route (16 inventoried) returns 401
without a session and non-401 with one; mutations require
session + CSRF; the legacy bearer token is rejected in v2;
SSE /v1/stream returns 401 without a session and 200
text/event-stream with one (real socket). No server changes
were needed: the 02.2 onRequest guard covers all /v1 routes.

Tests: auth-guard.test.ts 5/5; full ./scripts/verify.sh
exit 0 (backend 233 passed / 6 skipped, web 44 passed).

Security: no v2 bearer fallback; stream guarded like reads.

Commit: 02.3 guard inventory commit (this chunk).

Next: 02.4 — Private ingress and secret hygiene.

### Task: 02.4 — Private ingress and secret hygiene

State: done

Files changed:

- `test/ingress-hygiene.test.ts` (static deployment-file
  invariants + live security-header assertions)
- `docs/deployment.md` (private ingress/TLS/VPN section)

Acceptance: single-interface publish only, no wildcard/host
network/privileged mode, no Docker socket or host profile
mounts, .env/DB/key excluded from build context and git,
CSP/X-Frame-Options/nosniff/no-CORS on responses. Audit found
compose.yaml/Dockerfile/.dockerignore/.gitignore already
compliant; no changes needed there. VPN product choice
documented as pending actual configuration.

Tests: ingress-hygiene.test.ts 4/4; full ./scripts/verify.sh
exit 0 (backend 237 passed / 6 skipped, web 44 passed).

Security: regression test fails if a wildcard publish, host
profile mount, or secret inclusion is reintroduced.

Commit: 02.4 ingress hygiene commit (this chunk).

Next: 02.5 — Auth regression/guard review.

### Task: 02.5 — Auth regression/guard review

State: done

Files changed:

- `test/auth-api.test.ts` (rate limit, revocation, CORS denial)
- `web/src/api/client.test.ts` (authenticated client fixture)

Acceptance: 6th failed login returns 429; revoking all sessions
invalidates a live cookie; cross-origin requests receive no CORS
headers; the web client sends cookie credentials + in-memory
CSRF on reads/writes and no legacy bearer when a session is
held. Route inventory from 02.3 covers all privileged endpoints.

Tests: auth-api.test.ts 7/7, client.test.ts 2/2; full
./scripts/verify.sh exit 0 (backend 240 passed / 6 skipped,
web 46 passed).

Deviation / remaining risk: login at mobile viewport not
captured in a real browser (host Firefox sandbox, 00.1
finding); jsdom Login/client tests stand in. Retake at the
Phase 3/4 browser checkpoint.

Commit: 02.5 auth regression commit (this chunk).

Phase 2 complete. Next phase: 03 (runner bridge) per
PHASE_03_TASKS.md — read START_HERE.md first.
