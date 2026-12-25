# Dependency qualification — Pi Web v0.9.3 (task 00.5)

Pin: commit `0876cf4eecdc345da3a58f4418d5af96e45b33e7`. This
qualifies **only the adopted subset** from the 00.4 matrix. Every
other upstream dependency remains excluded until individually
reviewed; the upstream lockfile as a whole is **not** adopted.

## Adopted subset (SBOM)

| File                | Upstream blob                            | Content SHA-256                                                  | Imports                            | License |
| ------------------- | ---------------------------------------- | ---------------------------------------------------------------- | ---------------------------------- | ------- |
| `lib/ansi.ts`       | 1a074d88dfd9c2b089d61fa42bcb19adffcba621 | 5e31b7051b71ce946009877960a3c4866848d069e434ecaeb5b0735f4c69433c | none (pure regex/string functions) | MIT     |
| `lib/file-paths.ts` | dfa77e7b6fda515538376cbc94b9befc5bf9d0e3 | d25e553db9db6b2b15b7888ec96544c71fb21fbfc57ae4e1435260d67b11f720 | none (pure path-string functions)  | MIT     |

New dependencies introduced by the adopted subset: **zero**.
No install scripts, no native binaries, no network calls, no
profile access. The two files were also run offline (see V08
below), so their behavior is evidenced, not assumed.

## Full upstream lockfile (excluded, for the record)

- `package-lock.json` (blob 3894b16d), lockfileVersion 3,
  **1010 packages**, 15 root dependencies, 28 devDependencies.
- 9 packages declare install scripts (`hasInstallScript`),
  including `node-pty` 1.2.0-beta.15, `esbuild` 0.28.2,
  `protobufjs` 7.6.6, `@google/genai` 2.21.0, and
  `unrs-resolver` 1.11.1. None were run: the quarantine fetch
  used `--no-checkout`, and no `npm install`/`npm ci` was ever
  executed against this tree.
- 11 packages lack an `integrity` field (all nested
  `@earendil-works/*` packages under the Pi coding-agent
  dependency). These are part of the excluded Pi-SDK dependency
  tree; Argus already pins the Pi package itself in its own
  Dockerfile with frozen installs.
- Root `postinstall` script runs `bin/prepare-terminal.js`
  (native terminal setup) — **never run** and disallowed.
  Argus build policy stays `--ignore-scripts` for any future
  qualified package, with per-package lifecycle allowlisting
  only after sandbox execution against exact bytes.

## Allowed-script rationale

Allowed lifecycle scripts for the adopted subset: **none**
(the subset needs no install). For any future adoption, a
lifecycle script is allowed only when all of these hold:
exact bytes reviewed, executed once in an offline/no-egress
sandbox against synthetic data, no network/profile access, and
a written rationale in this file. Blanket `--allow-all-scripts`,
`npm audit fix`, and curl-to-shell helpers are prohibited.

## Advisory / provenance check

- Repo advisories: 3 published (see UPSTREAM_CANDIDATE.md):
  two high (GHSA-2gf4, GHSA-27c4 — skills-install RCE paths,
  excluded in 00.4) and one medium (clickjacking, header-level,
  addressed by Argus phase 2 headers). No advisory affects the
  two pure adopted files, which have no dependencies to audit.
- No upstream signatures/attestations exist for the pin; the
  compensating controls are this review, the offline execution
  below, and per-file SHA mapping (00.6).
- Registry integrity for the adopted subset is vacuous (no
  packages). Argus's own `package-lock.json` remains the only
  dependency source of truth.

## V07 / V08 validation

- **V07 (adversarial intake fixture):** the quarantine procedure
  itself is the fixture — a tree containing a `postinstall`
  lifecycle script, 9 install-script packages, a native
  `node-pty` dependency, an executable installer, and LAN
  binding scripts was fetched with hooks disabled and
  `--no-checkout`. Result: nothing executed, nothing imported,
  all privileged surfaces classified in 00.4. No host execution
  occurred at any point.
- **V08 (adopted files vs. provenance/SBOM, offline execution):**
  the two adopted files were extracted read-only from the
  quarantine object store and executed in a
  `--network none`, capability-dropped, non-root container:
  `lib/ansi.test.mjs` passes 3/3; `file-paths.ts` functions
  verified on synthetic inputs (space/`#` encoding, Windows
  filename, UNC prefix). Both files match the SBOM hashes
  above. No external traffic was possible.

## Update procedure

Upstream updates are never auto-tracked. A future candidate
requires: pin a new fixed tag/commit, repeat 00.3–00.5 (fetch to
quarantine, diff the manifest, re-review changed files, re-check
advisories and dependency graph), then re-run the V07/V08
checks before any merge. The adopted subset's SHAs in this
file are the baseline for diff detection.

## Status

00.5 pass for the adopted subset (2 pure files, zero
dependencies, no unresolved blocking issue). All other upstream
dependencies remain excluded/unknown and may not be imported
until qualified here.
