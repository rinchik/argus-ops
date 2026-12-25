# ADR-0027: Donor intake policy for Pi Web — reviewed subset only

- Status: **accepted** (2026-12-25).
- Related: [ADR-0024](ADR-0024-native-pi-integration-and-reviewed-pi-web.md),
  [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md),
  [ADR-0026](ADR-0026-isolate-pi-bridge-identity-and-shared-state-fence.md).
- Evidence: `progress/artifacts/phase-0/UPSTREAM_CANDIDATE.md`,
  `UPSTREAM_REVIEW_MATRIX.md`, `DEPENDENCY_REVIEW.md`.

## Context

Pi Web (`agegr/pi-web`) is a Next.js application that embeds a Pi
SDK session writer, a host terminal (`node-pty`), an installer, and
unauthenticated API routes. Two high-severity published advisories
(GHSA-2gf4, GHSA-27c4) target its skills-install endpoint. Argus
needs Pi Web's interaction design and some pure helpers, but must
never deploy its server, installer, terminal, or API.

## Decisions

1. **Pin, quarantine, classify.** Upstream is acquired only at a
   fixed tag/commit in a disposable, non-root quarantine container
   (hooks disabled, no submodules, `--no-checkout`, no profile or
   credential mounts). Every file is classified
   `adopt` / `rewrite` / `exclude` / `review required` in the
   review matrix before any import. Untraced files stay blocked.
2. **Adopted subset (initial).** Only two dependency-free pure
   helpers are adopted at this pin: `lib/ansi.ts` and
   `lib/file-paths.ts` (MIT, content SHAs recorded in
   `DEPENDENCY_REVIEW.md`), planned for `web/src/lib/ansi.ts` and
   `web/src/lib/file-paths.ts`. Import happens in the phase that
   needs them, with tests and provenance updated at that point.
3. **Everything privileged is rewritten or excluded.** Upstream
   `app/api/**`, `bin/**`, `lib/terminal-manager.ts`, `lib/npx.ts`,
   auth, model-config, plugin/skill install, self-update, and
   `dangerouslySetInnerHTML` components are excluded or rewritten
   against Argus contracts (phases 1–6). Upstream API, auth, and
   settings endpoints are never ported wholesale.
4. **Provenance is mandatory.** `third_party/pi-web/` holds the
   MIT `LICENSE`, `NOTICE`, and `PROVENANCE.md` with exact commit,
   per-file blob hashes, content SHAs, and target mapping. No
   upstream file enters the build without a provenance entry.
5. **Dependencies.** The upstream lockfile is not adopted. The
   adopted subset adds zero dependencies. Any future dependency
   requires 00.5-style qualification (exact versions, integrity,
   lifecycle-script review, advisory scan) before use.
6. **Updates are manual and re-reviewed.** Never track `main` or
   `latest`. A future pin repeats acquisition, diff, review, and
   offline validation; the adopted SHAs in `DEPENDENCY_REVIEW.md`
   are the diff baseline.
7. **No upstream execution.** Upstream scripts, workflows,
   `AGENTS.md` instructions, and lifecycle hooks are untrusted
   data and are never executed on the host or in production.

## Consequences

- Phase 1 may adopt reviewed presentational layout only after
  re-checking the matrix; privileged behavior is Argus-owned.
- The two adopted helpers are the only upstream code approved at
  v0.9.3; all other features are fresh implementations.
- If a future pin changes an adopted file, its SHA mismatch
  blocks import until re-reviewed.
