# Phase 10 — Discord retirement and local launch acceptance

## Outcome

Discord is retired. The local, no-login native deployment is running against
the operator's real shared Pi profile at `http://127.0.0.1:8090`.

## What changed

- **No browser login (local mode).** `ARGUS_AUTH_MODE=legacy` in
  `compose.native.yaml` and `docker/native.env`; `ARGUS_API_TOKEN` and
  `ARGUS_WEB_SESSION_SECRET` removed. Loopback-only host publishing
  (`127.0.0.1:8090`) is the access control, matching the local Pi CLI
  harness. `requireAuth` now returns immediately when no token is
  configured (the Docker Desktop host-gateway peer is not loopback, so a
  loopback-only check rejected the legitimate publish). Token-configured
  deployments still require the bearer token.
- **Discord runtime removed (commit `6455cf9`).** Deleted `src/discord/`
  (adapter/authz/commands/format) and `test/discord.test.ts`; removed the
  `ARGUS_DISCORD_*` config block and fail-closed allowlist validation;
  removed `discord` from `App`/`ServiceStatus` and the Overview checks UI;
  dropped the `discord.js` dependency (lockfile −276 lines). Retired env
  vars are ignored by config. Legacy `source='discord'` rows, metrics
  fixtures, and the discord-token redaction rule are preserved as history.
  `docs/discord-setup.md` is bannered historical; README/dashboard/api/
  runbook/architecture updated.

## Live verification (real profile, `~/.pi/agent`)

After rebuilding `argus` from the Discord-free tree:

- `GET /v1/health` → `{"status":"ok"}`; UI → 200; no login prompt.
- `GET /v1/native-files/roots` → workspace and `pi-profile` handles.
- `GET /v1/native-resources/models` → `muse-glimmer-1.5:30b-nvfp4`,
  provider `local`, available.
- Unauthenticated `POST /v1/tasks` → `discord-retired-ok` (completed).
- Resume of the resulting native session → `resume-after-retire-ok`
  (completed).
- Profile ownership was already held (`browser`, epoch from the earlier
  acquire); acquire correctly denied a second browser acquire.

Earlier in this session the same deployment proved: fresh chat
(`argus-native-ok`), resume, CLI→browser continuity (`cli-turn-ok` quoted
by the browser), credential-path denial (`/run/certs/worker/worker.key`),
and a browser `memory_write` landing in real `~/.pi/agent/memory/MEMORY.md`.

## Validation

- `./scripts/verify.sh` exit 0: backend 314 passed / 8 skipped, web 50,
  worker 111, relay 17, egress 14 (all suites in the gate).

## Known limitation

Container SSH to LAN hosts times out: Docker Desktop's VM has no route to
the host LAN (even the Mac's own LAN IP:22 times out from `pi-egress`),
while host `ssh` and `host.docker.internal:11434` (Ollama) work. This is a
platform routing limitation, not a configuration defect. Host CLI SSH
remains the working path; container SSH is not claimed.

## Remaining

- Messaging UI redesign to upstream pi-web capability/design — owner to
  supply the UI development plan; no UI work started.
- Nothing pushed.
