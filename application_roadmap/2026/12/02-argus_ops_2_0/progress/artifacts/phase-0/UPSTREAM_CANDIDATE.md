# Upstream candidate — Pi Web (task 00.3, quarantine acquisition)

Pinned, inert acquisition only. No upstream code was executed,
imported, built, or checked out into the repository; the fetch
stayed in a disposable quarantine container with a temporary
workspace, an empty synthetic `HOME`, no profile/env/Docker-socket
mounts, hooks disabled, and no submodule recursion.

## Candidate

- Repository: `https://github.com/agegr/pi-web` (official remote
  only).
- Pin: tag **v0.9.3**, annotated tag object
  `c790e49c1a36f362c0e28182c991fe5176b527dd`, commit
  **`0876cf4eecdc345da3a58f4418d5af96e45b33e7`** (2026-09-23,
  "Release v0.9.3").
- Release: published 2026-09-23, not a draft, no release assets.
- License: **MIT** (root `LICENSE`, © 2026 agegr; `package.json`
  `license: MIT`).
- Signature/attestation: the tag is **annotated but unsigned**
  (no PGP signature block) and no release attestations were
  published. Compensating control: full source review in 00.4–00.5
  before any adoption; never trust the pin alone.

## Acquisition

```sh
git -c core.hooksPath=/dev/null clone --no-checkout --depth 1 \
  --branch v0.9.3 https://github.com/agegr/pi-web.git src
git ls-tree -r HEAD --format="%(objectmode) %(objecttype) %(objectname) %(path)"
```

Run inside an ephemeral `node:24-bookworm-slim` container as a
non-root user (git installed in the disposable container only).
Candidate files were **not** extracted into the repo; quarantine
lives outside the repository and is disposable.

## Tree fingerprint

- 570 blobs total; no submodules, no symlinks, no gitlinks.
- Single executable: `bin/pi-web.js` (mode `100755`) — treated as
  high-risk entrypoint in 00.4.
- Top-level layout: `lib/` (269), `components/` (89), `app/` (75,
  incl. `app/api` routes), `public/` (73), `hooks/` (17),
  `docs/` (14), `e2e/` (8), `bin/` (6), plus `proxy.ts`,
  `next.config.ts`, `package.json` / `package-lock.json`,
  `AGENTS.md`, `CONTEXT.md`, `LICENSE`.
- Next.js app (Node ≥ 22.19); upstream `AGENTS.md` instructions
  were **not** followed — upstream instructions are untrusted data.

## Advisories (public GitHub Security Advisories, checked 2026-12-25)

| GHSA                | Severity | Summary                                                                                                 |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| GHSA-x6m3-jc9j-ghhx | medium   | App page can be framed by any website (clickjacking)                                                    |
| GHSA-27c4-4q39-ph85 | high     | DNS-rebinding bypass of cross-origin API guard re-enables unauthenticated RCE via `/api/skills/install` |
| GHSA-2gf4-x3m8-rh6x | high     | Unauthenticated CSRF-able RCE via `POST /api/skills/install` (all-interfaces default bind)              |

These two high advisories target upstream install/API routes —
direct evidence that upstream API endpoints must be **excluded or
reimplemented** against Argus contracts (phases 2–4), never ported
wholesale (plan S2 step 5). Whether v0.9.3 contains fixes must be
verified in 00.4 by tracing the affected routes; the advisory
publication dates (2026-10-08, 2026-12-24) are after the v0.9.3
release date (2026-09-23), so a fix in this pin cannot be assumed.

## Status

00.3 pass: source is pinned and inert. Next: 00.4 review candidate
file batches (manifest, package/build, privileged endpoints first),
classifying every proposed file as `adopt` / `rewrite` / `exclude`
/ `review required`.
