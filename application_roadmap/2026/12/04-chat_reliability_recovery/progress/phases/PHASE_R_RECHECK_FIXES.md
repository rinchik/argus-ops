# Recheck fixes · after PHASE_R_HANDOFF_RECHECK

Status: **confirmed defects fixed and deployed; some START_HERE
scenarios remain untested (listed below, not claimed).**
Identity: `muse-glimmer-1.5:30b-nvfp4`, ollama, xhigh, PI.
Deployed at `http://127.0.0.1:18090` (Pi 1.12.0, bundle
`index-CUUjQkaa.js` + later argus rebuild; health `ok`).

## Fixed (recheck items 1–6)

1. **Verifier approval denial removed first** (`a804eef`).
   `recovery-live-verify.mjs` `waitSettled` never approves or
   denies; on timeout it logs only a read-only pending count.
   Guard test `test/verification-scripts.test.ts` fails if any
   live script decides an approval or prints raw assistant
   text/request bodies. Tools/rejection/Stop now assert
   observed POST/cancel counts, per-turn deltas, and exact
   persisted entries; mobile sends use Send.
2. **Stop bound to one send** (`228174a`, `aa91066`).
   Pure `abort-intent` helper (run + session keyed, Stop-twice
   idempotent, superseded by a new send). Definite rejections
   and settlement clear the intent. Found live: a rejected
   first turn reconciled into a history 404 and flipped the
   new chat into recovery with no composer — definite
   rejections on new sessions now reset locally and keep the
   composer. `scripts/stop-repro.mjs` (delayed POST → Stop →
   400 → distinct send) passes live: draft restored, 1 task
   POST, 0 cancels for the rejected send, 0 stale cancels for
   the second, marker persisted once.
3. **Fresh attachments** (`faf4054`). Uploads create unbound
   metadata rows (migration 18: nullable `message_id`,
   surrogate row key so repeated bytes bind per task);
   `recordAttachments` binds or records per-task rows.
   Deployed API: upload 201 → native session 201 → task 201
   (was 400 `unknown_attachment`), task reached `completed`.
   History oversized images are dropped with a `truncated`
   flag instead of undecodable mid-base64 slices (worker
   test); UI shows a placeholder when there is no payload.
4. **Retry identity** (`faf4054`). Native-dispatch
   idempotency now requires exact attachment-set equality in
   both directions (zero↔one). Test covers add and remove.
5. **Bridge lookup scans** (`faf4054`, migration 19).
   Expression indexes on `op`, `json_extract(taskId/sessionId)`
   and `created_at DESC`. Test asserts `SEARCH`, no `SCAN` /
   temp B-tree, and newest-match on a populated fixture.
6. **SSH refresh** (`0a0f764`). Default selection is the
   config's Host set following `Include` the way OpenSSH
   resolves it (additions appear, removals drop out);
   `--alias`/`--remove` for explicit sets. Prior
   diagnostics/approvedCommands carry only when host, port,
   user and identity are unchanged. Targets + env are
   validated before either write, with targets rollback if
   the env rename fails. Synthetic test passes.

## Verification

- `./scripts/verify.sh` exit 0 at `a833ba1`: control 347,
  web 94, worker 171, relay 20, egress 16.
- Post-gate hook change (`aa91066`): web `tsc --noEmit`
  passed; eslint 0 errors (2 pre-existing dep warnings).
- Live browser (Playwright 1.52.0, deployed app):
  - Chromium desktop core: turns first-paint 103.6s / 2.8s /
    3.6s, totals 122s / 23s / 24s; each answer persisted
    exactly once after reload (history API, exact text
    blocks).
  - Firefox desktop core: first 64.1s / 16.7s / 16.4s,
    persisted 1,1,1. Chromium mobile (390×844): 51.7s /
    23.7s / 22.4s, persisted 1,1,1. First paint measures
    first assistant-role paint (thinking or answer).
  - Tools (Chromium desktop, no approval decisions):
    `whoami` inline worker output, Dell `uptime`, Pi-hole
    latest 10 blocked queries via the named skill — all
    settle. A generic Pi-hole prompt intermittently led to
    an opaque-shell approval wait (correctly undecided by
    the verifier); naming the skill made it settle.
  - Rejection (synthetic 400): draft restored, task POST
    observed. Stop: cancel POST observed, next answer
    persisted once.
  - Memory (synthetic marker): settled, assistant-role
    delta contains the marker.
- Migrations 18/19 applied to the live database at deploy.

## Not verified (do not claim)

- Real automatic compaction crossing the deployed
  32,768-token threshold in a dedicated chat; sustained
  30-turn tool-heavy long-chat behavior.
- Model switching (A→B→A, smaller/unavailable model)
  rendered end-to-end; full R.14 control inventory.
- SSH refresh through deployed egress after recreation
  (refresh itself is synthetic-tested; worker reloads
  targets per probe).
- Image upload through the browser composer UI (API path
  verified; composer image flow uses the same upload then
  task endpoints).
- Firefox/mobile tools (core only, by design in the script).
- Semantic memory embeddings (offline/qmd-owned, as before).

## Residual risks

- Cold first turn remains model-bound (~1–2 min); warm
  turns are ~2.8–3.6s first paint.
- Pi-hole prompt wording can still route the model to
  opaque shell; the approval gate then waits correctly
  rather than auto-deciding.
