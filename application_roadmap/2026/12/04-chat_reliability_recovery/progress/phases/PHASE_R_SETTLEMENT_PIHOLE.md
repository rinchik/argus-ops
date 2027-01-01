# Settlement fix and Pi-hole credential chain (resume from 8c7ba4a)

Deployed under the native overlay (`compose.yaml` + `compose.native.yaml`,
`--profile bridge`, `docker/native.env`) at `http://127.0.0.1:18090`,
Pi 1.12.0, bundle `index-CCVRypTw.js` at redeploy. Plain
`docker compose up` was found to drop the host port: Docker Desktop
29.8 does not forward published ports from `internal: true`
networks, which is exactly why the native overlay adds the
non-internal `frontend` network. Do not redeploy without the overlay.

## Chat settlement defect (fixed)

Root cause: normal sends set `rpcPromptPendingRef`, but
`argus-event-source.ts` emitted only `agent_end`/`agent_settled` on
`run.done`/`run.error`, never the `prompt_done` the hook clears on.
`agent_settled` was suppressed while a prompt was pending, so Send
stayed unavailable until the 15 s reconciliation poll.

Fix (commit `cca9c13`): adapter emits `prompt_done` between
`agent_end` and `agent_settled` on both terminal frames; the hook's
`agent_settled` now completes a still-pending prompt exactly once
(`notifyPromptStage` still guards per run) as a fallback. Poll kept
for missed events. Adapter tests pin the terminal ordering.

Live proof (`scripts/settlement-browser-verify.mjs`, new in
`c0551ba`, formatted in `8ab1ffb`): all four lanes pass —
Chromium/Firefox × desktop/phone. Server busy→idle to Stop hidden:
4–116 ms (budget 3000 ms), two distinct turns, exactly one saved
assistant entry per send, both answers persist after reload, no
page/console errors. Verifier defects found and fixed in the
verifier only: Firefox `waitForURL`/`waitForFunction` (CSP),
Firefox composition-end Enter grace (100 ms app guard, correct for
IME), phone drawer and mobile Send-button semantics.

## Pi-hole natural request (credential chain fixed, answer partial)

Root cause: `compose.native.yaml` set `PIHOLE_*` on `pi-worker`
(`acb47f7`), but `worker/src/pi-rpc.ts` builds an allowlist child
env that dropped them, and the skill merges `PIHOLE_*` from
`os.environ` with top precedence. Fix (`8974b0e`): forward exactly
`PIHOLE_BASE_URL`, `PIHOLE_APP_PASSWORD`, `PIHOLE_INSECURE_TLS`;
regression test proves the three arrive and an unrelated canary
does not.

Live proof: after worker rebuild, a browser chat asking "Give me
the latest 10 blocked queries in Pi-hole" (skill not named)
executed the skill and returned real blocked-query timestamps
(4 tool results). The test task was cancelled by the operator
agent at 240 s while the model was still formatting timestamps
into a final answer — credential/discovery chain verified, final
ten-item rendering not proven within budget. Recorded as partial,
not passed.

## Reused / verified this run

- Title lane (`title-history-browser-verify.mjs`, Chromium
  desktop): real turn, generated title persisted. One transient
  HTTP 503 on task POST on first attempt; retry passed.
- History lane: in-app viewer, search, zero downloads on open,
  explicit Download JSON. Image-only lane: one image block, no
  invented caption. All live, Chromium desktop.
- `browser-verify.mjs` (no chat): shell, 10 profile models,
  inventory 6 packages, session discovery, mobile composer.
- SSH refresh synthetic test passes. Memory live check not
  rerun (prior evidence retained).
- Full `./scripts/verify.sh` passes (format, lint, typecheck,
  control/web/worker/relay/egress tests, builds).

## Remaining limitations

- Pi-hole ten-item final answer rendering unproven (slow model
  formatting); Stop/cancel of that task verified.
- Firefox/phone title and history lanes not rerun this pass
  (Chromium desktop only); settlement covered all four lanes.
- Long-chat R.25–R.27, 30-turn compaction, R.14 control inventory
  and SSH deployed-chat scenarios remain open backlog items;
  no claims made for them here.
