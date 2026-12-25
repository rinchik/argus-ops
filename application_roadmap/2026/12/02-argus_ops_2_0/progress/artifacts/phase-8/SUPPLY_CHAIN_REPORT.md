# Phase 8 — Final source and dependency audit (08.1)

Audit point: after 07.5 (HEAD before this card).

## Findings

- **No upstream dependencies adopted.** `package-lock.json`
  and `web/package-lock.json` are unchanged since 00.5
  (`81e2d89`). The donor `agegr/pi-web` contributes no
  packages, lock entries, or executable files. Adopted
  upstream files remain the two pure modules recorded in
  ADR-0027 (`lib/ansi.ts`, `lib/file-paths.ts`); Phase 1
  adopted no upstream UI files at all.
- **New internal packages only.** Since 00.5, the only
  lock additions are `worker/`, `relay/`, `egress/`, and
  `shared/runner-protocol/` — all first-party. Their only
  runtime dependency is `zod@^3.25.76`, already present in
  the root lock. Dev dependencies are the same pinned
  typescript/vitest/@types/node ranges as the root.
- **Install hooks disabled everywhere.** Every gate and
  Dockerfile stage installs with `--ignore-scripts`, so
  transitive `hasInstallScript` entries (esbuild/vitest
  platform packages) never execute lifecycle scripts.
- **Pinned tools.** Pi runtime is pinned to
  `@earendil-works/pi-coding-agent@1.10.0` in the worker
  and dev images. Node base images are `node:24-bookworm-slim`.
  The upstream tag is annotated but unsigned — recorded
  as a residual risk in 00.3; no signature is claimed.
- **Binary origin.** The only binaries executed are the
  pinned Pi package (npm, locked) and the distro `git`
  added to the dev/worker images via apt. No downloaded
  scripts, hooks, or workflows were executed during the
  project.

## Residual risks

- Docker Hub / npm registry availability is assumed for
  image and package fetches; offline rebuilds are not
  proven (the 00.5 offline validation covered the adopted
  subset only).
- Upstream advisories from 00.3 were never fixed-upstream
  verified; the intake policy (no auto-sync, re-audit on
  any future adoption) stands.

## Verdict

No unknown executable or unresolved critical/high risk
found in adopted or added code. Any future dependency or
upstream adoption requires a fresh audit of this kind
before merging.
