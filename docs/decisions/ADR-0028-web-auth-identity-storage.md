# ADR-0028: Web authentication identity storage

- **Status:** Accepted (task 02.1)
- **Date:** 2026-12-25
- **Context:** 2.0 requires browser login, hashed sessions, and CSRF
  protection (Phase 2) without breaking the 1.x loopback/API-token
  mode. Secrets must stay out of logs, the database must store no
  raw credentials, and production misconfiguration must fail at
  startup rather than degrade silently.

## Decision

- `ARGUS_AUTH_MODE=legacy` (default) preserves 1.x behavior exactly.
  `v2` is fail-closed: startup fails unless
  `ARGUS_WEB_SESSION_SECRET` is set, at least 32 characters, and
  distinct from `ARGUS_API_TOKEN`. The API bearer token is never a
  fallback for v2 browser auth.
- Owner credential: a single `owner_credentials` row (migration v3)
  storing only a scrypt hash (`scrypt$N$r$p$salt$hash`, Node
  built-ins, N=16384 r=8 p=1). Created/rotated only by the private
  Compose bootstrap command `npm run auth:bootstrap`, which reads
  the password from stdin — never argv, files, or the environment.
- Browser sessions: `browser_sessions` stores the SHA-256 hash of
  the session token plus idle/absolute expiry and a `revoked_at`
  marker. The raw token lives only in the client cookie. Sessions
  are revocable individually or all at once.
- `auth_audit` records safe metadata only (event kind, coarse
  detail such as a failure reason). Never passwords, tokens, or
  hashes.
- Login, CSRF, rate limiting, and route guards are implemented in
  02.2–02.3 against this storage; this ADR covers storage and
  configuration only.

## Consequences

- Legacy deployments see no behavior change.
- v2 deployments must run the bootstrap command once before
  first login; missing credential or secret is an explicit
  startup error, not an open login.
- Session and credential rotation is an operator action via
  Compose; there is no browser-side credential reset.
