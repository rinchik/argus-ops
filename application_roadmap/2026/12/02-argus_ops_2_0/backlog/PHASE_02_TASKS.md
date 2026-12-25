# Phase 2 — Private authenticated control plane

[Backlog index](ARGUS_OPS_2_0_BACKLOG.md) · [Start here](START_HERE.md) ·
[Progress note](../progress/phases/PHASE_2_IMPLEMENTATION.md) ·
[Master plan](../plans/ARGUS_OPS_2_0_MASTER_PLAN.md) ·
[Architecture](../plans/ARCHITECTURE_AND_PROTOCOL.md) ·
[Security](../plans/SECURITY_AND_UPSTREAM_INTAKE.md) ·
[Feature and validation matrix](../plans/FEATURE_PARITY_AND_VALIDATION.md)

**Test shorthand:** see the [backlog index](ARGUS_OPS_2_0_BACKLOG.md#test-commands). Complete cards
sequentially and close them only with acceptance evidence and the full gate.

Read architecture B–C, [X4](../plans/EXECUTION_EDGE_CASES_AND_GATES.md) and security S3/S5 (V01–06). Keep runner and old execution path disabled in
new private mode while validating auth against synthetic state.

- [x] **02.1 — Configuration and secure identity storage.** `src/config/index.ts`, `.env.example`,
      `src/db/migrations.ts`, `src/db/store.ts`, `src/api/auth/`: define fail-closed production auth config, explicit legacy/v2 separation,
      owner credential hash/bootstrap via documented private Compose command, expiry/revoked browser sessions, separate secrets, no ambient real
      `.env` in dev/test. Add next migration for browser session and safe audit metadata after v2. Use
      reviewed crypto (Node built-ins preferred); no raw credential DB/log. Test `backend test/config.test.ts`,
      `test/db.test.ts` and new auth-store test. **Pass:** invalid/missing prod settings fail explicitly;
      old migrations upgrade and new DB works, auth record redacted. Add auth ADR.
- [ ] **02.2 — Login/session/CSRF.** `src/api/auth/`, `src/api/server.ts`, `web/src/api/client.ts`,
      login view and route gate. Implement login/logout/session status, hashed credential verification,
      rate limit, cookie attributes, idle/absolute expiry, rotation/revocation, reauth and CSRF, including login origin. Remove browser reliance
      on stored `argus.apiToken` for new auth mode while maintaining a isolated legacy mode during
      migration with no v2 bearer fallback. Test `backend test/auth-api.test.ts` (new) and web auth/client tests. **Pass:** V01/V03
      login, spoof, expiry, logout, protected read/write, denied action leaves no task. Never weaken 1.x
      fail-closed off-loopback guard. V2 rejects legacy auth fallback and untrusted proxy headers.
- [ ] **02.3 — Guard every route and stream.** `src/api/server.ts`, routes/hooks: inventory all
      REST/health/static/SSE/download/mutation endpoints; enforce exact Host/Origin, trusted proxy header policy, fetch metadata,
      auth and CSRF before handling, scoped ownership. Health response minimal, no unauthenticated logs
      or readiness details. Test `backend test/api.test.ts`, `test/dashboard-api.test.ts`,
      `test/attachments-api.test.ts`, new `test/request-security.test.ts`. **Pass:** V01/03/04 negative
      attempts cannot mutate/read, valid stream resumes, auth revoked closes active connection. Preserve
      existing `/v1/stream` snapshot contract. Apply X6 safe projections to v2 legacy reads including
      both event endpoints and `web/src/pages/ExecutionDetail.tsx`. Verify V24 with old raw fixtures.
- [ ] **02.4 — Private ingress and secret hygiene.** `compose.yaml`, `Dockerfile`, `.dockerignore`,
      `.gitignore`, `.env.example`, `docs/deployment.md`: ensure proper production TLS/loopback contract,
      no wildcard host publishing, private profile absent, recheck test/dev isolation from 00.0, CSP/XFO, `nosniff`, safe caching, no public tunnel. Document VPN product choice
      still pending actual configuration. Test controlled non-production ingress and fake secret checks
      V04–06. **Pass:** loopback and auth controls enforced in isolated deployment; no real credentials in
      test container. Separate relay client/worker server credentials added in phase 3.
- [ ] **02.5 — Auth regression/guard review.** Verify existing `/v1` UI under authenticated fixture,
      rate-limit/CSRF/revocation cases, CORS denial and login/browser mobile. Route inventory test asserts
      all privileged endpoints use auth. **Pass:** all V01/03/04/05/06 cases applicable before runner
      implemented, full verify and docs describing new mode. V02 remote VPN proof remains phase 9.
