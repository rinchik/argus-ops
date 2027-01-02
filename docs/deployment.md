# Deployment

> **Version scope:** Use the native 2.0 deployment below for the shared Pi profile. The older
> 1.x instructions further down are historical until Discord retirement is complete. All Argus
> builds and runtime remain in Compose. The owner handles external VPN access independently.

Docker + Docker Compose are the only host prerequisites
([ADR-0001](decisions/ADR-0001-compose-only-deployment.md)). The baseline
and 2.0 do **not** create launchd/systemd services. See the
[roadmap](roadmap.md) for the shared-profile container design.

## Native 2.0 shared-profile deployment (09.1a2)

The native overlay (`compose.native.yaml` + `docker/native.env`, from
`docker/native.env.example`) is the deployable shared-profile
configuration. It is **not** the legacy `compose.yaml` alone: the
overlay clears the control plane's `env_file` and replaces its volumes and
network list. Compose uses `docker/native.env` for interpolation. Only named
settings reach the API. Pi-hole credentials belong exclusively to the worker.
The API joins `bridge` and `frontend`. The base-only `publish` network is
excluded. Running plain `docker compose up` can replace the native API with
the legacy image while leaving the native worker running.

Boundaries enforced by the overlay and checked by
`scripts/check-native-config.sh`:

- Control plane: named data volumes + fence bind + its own
  `bridge` identity subdir only. No Pi profile, session, memory,
  workspace, or SSH mount.
- Relay: only its `relay-bridge`/`relay-exec` client identities
  and the `bridge-ca`/`worker-ca` public CAs. Worker: only its
  own `worker` identity, plus the relay execution-client
  fingerprint allowlist (`ARGUS_WORKER_EXECUTION_CLIENT_FINGERPRINTS`,
  computed from the relay-exec cert). No service mounts the whole
  certs directory.
- The overlay keeps the base `argus-ops` project name, so the
  existing `argus-ops_argus-data` / `argus-ops_argus-pi-config`
  volumes (history, statistics, media) are preserved.
- Worker: profile read-only except the `sessions` and `memory`
  subtrees; fence read-only; journal writable; SSH credential
  directory read-only; project root read-only; egress only via
  `pi-egress` to the configured local Ollama endpoint via
  `ARGUS_EGRESS_CONNECT_HOSTS` (model authorities only) plus
  approved SSH target `host:port` entries in
  `ARGUS_EGRESS_SSH_HOSTS`. An authority in both lists is a
  configuration conflict the gateway rejects immediately. Pi spawns in
  `ARGUS_PI_CONTAINER_CWD` (validated inside
  `ARGUS_PI_ALLOWED_CWDS`), never the sessions directory.

SSH target refresh: after adding or changing a host alias in the
operator's `~/.ssh/config`, regenerate the worker's scoped
`targets.json` and the egress SSH allowlist from it without
copying identities or executing host hooks (read-only `ssh -G`
expansion only):

```sh
node scripts/refresh-ssh-targets.mjs \
  --credential-dir "$HOME/.argus-ops/ssh" \
  --output "$HOME/.argus-ops/ssh/targets.json" \
  --env-file docker/native.env --dry-run   # inspect first
node scripts/refresh-ssh-targets.mjs \
  --credential-dir "$HOME/.argus-ops/ssh" \
  --output "$HOME/.argus-ops/ssh/targets.json" \
  --env-file docker/native.env
```

With no `--alias`, the config is authoritative: every `Host`
block (including `Include` files, resolved the way OpenSSH
resolves them) is refreshed, so additions appear and aliases
removed from the config drop out. Use `--alias` for an
explicit set and `--remove` to exclude one. Only aliases
whose identity file is already provisioned in `keys/` (mode 0400) are imported; `ProxyJump`, agent and certificate hosts
are reported and skipped. Prior `diagnostics` and
`approvedCommands` are preserved only when the resolved
host, port, user and identity are unchanged — authorization
never carries to a different destination. Targets and the
env allowlist are validated before either file is replaced.
Then recreate the worker and egress gateway:
`docker compose --env-file docker/native.env -f compose.yaml -f compose.native.yaml --profile bridge up -d pi-worker pi-egress`.
Synthetic self-test: `sh scripts/test-refresh-ssh-targets.sh`.

Only `argus` publishes a host port. Keep the native no-login deployment on
loopback. Host validation remains enabled. A healthy container alone does
not prove the published port works or that the native API is running.

For the first real installation, complete the approved profile/volume backup and ensure the CLI
has released mutable state. Set the real profile, local model and scoped credential paths in the
ignored native environment and start the app directly:

```sh
cp docker/native.env.example docker/native.env   # fill real values, never commit
docker compose --env-file docker/native.env -f compose.yaml \
  -f compose.native.yaml --profile bridge up -d --build
```

Open the configured local application address (default `http://127.0.0.1:18090` on this machine) without a login.
The operator's own remote-access setup is outside these startup instructions. Use the same Compose
project and native env for subsequent launches. The app and Compose already validate required
configuration, ownership, identity and authorization. Troubleshoot actual startup errors using
`docker compose logs`; `scripts/preflight.sh --native --env-file docker/native.env` and
`scripts/check-native-config.sh` are optional diagnostics. `scripts/native-smoke.sh` is an isolated
development integration test for changed native code. These scripts are not required on each launch,
chat turn, CLI handoff or resource use.

Browser file browsing, manual terminals and staged media run
through the worker (allowed project roots only; file mutations
are approval-gated and denied until an approval channel exists;
terminals are operator-only, never model-callable).

The reviewed Pi pin is 1.12.0. For initial real attachment use `scripts/backup.sh` while the owner
processes are stopped; pass the profile dir as the third argument for the two-domain backup, which
requires `ARGUS_SERVICES_STOPPED=1`. Reuse the verified restore/rollback rehearsal for unchanged
backup tooling. The real Pi profile stays authoritative; do not restore or replace it during normal
startup.

## Requirements

- Docker Engine with the Compose plugin (verified with Docker 29.x,
  Compose v5.x; the compose file uses the optional `env_file` form which
  needs Compose ≥ 2.24).
- Native builds only: `linux/arm64` (Apple Silicon) and `linux/amd64`. No
  x86 emulation is used or needed on Apple Silicon.
- A reachable Ollama on the host (default
  `http://host.docker.internal:11434` from inside the container). The
  container never runs its own Ollama or downloads weights.

## Install

```sh
git clone <your-forgejo-remote> argus-ops && cd argus-ops
cp .env.example .env
# edit .env: ARGUS_DISCORD_TOKEN + allowlists (required to enable Discord),
# ARGUS_PI_MODEL / ARGUS_PI_PROVIDER if your primary model differs.
docker compose up -d --build
docker compose ps          # wait until argus is "healthy"
curl http://127.0.0.1:18090/v1/health
```

Open the dashboard at **http://127.0.0.1:18090** (this machine's `ARGUS_API_HOST_PORT`; compose default 8090) — no login (loopback
default). The dashboard and API are built and served from the same
container image (`web-build` Docker stage → `dist/web`); upgrading the
image upgrades both. See [dashboard.md](dashboard.md) and
[pi-resources.md](pi-resources.md) for resource mounts. See the LAN
section below for access from other devices.

First boot creates the named volumes (`argus-ops_argus-data`,
`argus-ops_argus-pi-config`, …), seeds the Pi config from the image, applies
migrations, and starts the API on the `ARGUS_API_BIND` host interface
(`127.0.0.1:18090` on this machine).

## LAN access (single interface IP)

To reach the dashboard/API from other devices on the local network,
publish on the host's LAN address only — never `0.0.0.0`
([ADR-0023](decisions/ADR-0023-lan-single-interface-publish.md)):

```sh
# .env — replace 192.168.0.102 with this host's LAN IP (ifconfig)
ARGUS_API_BIND=192.168.0.102
ARGUS_API_ALLOWED_HOSTS=192.168.0.102
ARGUS_API_TOKEN=<generate a long random token, e.g. openssl rand -hex 32>

docker compose up -d          # recreates the container with the new publish

docker compose ps             # PORTS should show 192.168.0.102:18090->8090/tcp (host port follows ARGUS_API_HOST_PORT)
curl http://192.168.0.102:18090/v1/health                                   # 200, no token
curl http://192.168.0.102:18090/v1/overview                                  # 401 without token
curl -H "Authorization: Bearer $ARGUS_API_TOKEN" http://192.168.0.102:18090/v1/overview  # 200
```

- The token is **mandatory** off-loopback: the server returns `401` for
  non-loopback requests when no token is configured (fail closed), and
  `421` when the `Host` header is not in the allowlist.
- Binding the LAN IP replaces loopback access (`127.0.0.1:18090` stops
  answering); use the LAN IP from this host too. Reserve/static-assign
  the address — if it changes, the publish fails to bind.
- The dashboard has no login form: store the token in the browser with
  `localStorage.setItem('argus.apiToken', '<token>')` (DevTools console),
  then reload. `/v1/health` stays public; everything else needs the
  bearer header.
- **Hidden from the outside world:** no router port forwarding and no
  `0.0.0.0` publish; keep the macOS Application Firewall enabled. The
  API is plain HTTP, so this is safe only on a trusted LAN/VPN — never
  forward it to the internet without TLS in front.
- VPN later: set `ARGUS_API_BIND` to the VPN interface IP and list it in
  `ARGUS_API_ALLOWED_HOSTS` — no code change.

Without `ARGUS_DISCORD_TOKEN` the service still runs (API only); the Discord
adapter logs a warning and stays disabled.

## Isolated test and development (task 00.0)

`compose.yaml` is production only. Test and dev services live in
`compose.test.yaml` and run only through the wrappers below. Each run
stages tracked plus intended untracked (non-ignored) source into a
temporary directory outside the repo, rejects `.env`, database, key, and
symlink paths, clears inherited `ARGUS_*`/`COMPOSE_*` variables, asserts
the rendered Compose config (staging bind, synthetic env, no
`/host-workspace`, Docker socket, production volumes, or `0.0.0.0`
publish), then runs with the committed fake-only `docker/test.env`,
project `argus-ops-test`, and `--no-deps`. The in-container
`scripts/check-isolation.sh` re-asserts env and mounts before the
requested command. Integration tests stay disabled
(`ARGUS_INTEGRATION_TESTS=0`).

```sh
./scripts/verify.sh                               # all gates (backend + frontend)
./scripts/verify.sh -- npm run test -- test/verify-isolation.test.ts
./scripts/dev.sh                                  # watch mode, loopback only
```

The isolated `dev` service mounts only the synthetic fixture in
`docker/test-workspace` at `/host-workspace:ro` — never the host
workspace. Never invoke `docker compose --profile test|dev` directly;
it will fail without `ARGUS_TEST_SOURCE_DIR`, by design.

## Daily operations

```sh
docker compose logs -f argus        # structured JSON logs
docker compose restart argus        # restart the service
docker compose down                  # stop (volumes persist)
docker compose pull                  # n/a: local builds; see Upgrade
```

Health: the container healthcheck polls `/v1/health`; `docker compose ps`
shows `healthy` once the API answers. The authenticated overview displays individual
service states for diagnostics. It is not required to use the application.

## Upgrade

```sh
git pull
docker compose build --pull argus    # rebuild image (pinned Pi + deps)
docker compose up -d                  # recreate the container
docker compose ps                     # wait for healthy
```

- Durable state (database, Pi config, workspace) lives in named volumes and
  is untouched by rebuilds.
- **Re-sync seeded prompt files on existing installs.**
  `docker/pi-config/agent-instructions.md` and
  `docker/workspace-default/AGENTS.md` are copied into the named volumes
  only on first use, so upgrades that change them do not reach a running
  agent. After `docker compose up -d --build`, copy them in and restart:

  ```sh
  docker compose cp docker/pi-config/agent-instructions.md argus:/var/lib/argus/pi-config/agent-instructions.md
  docker compose cp docker/workspace-default/AGENTS.md argus:/var/lib/argus/workspace/AGENTS.md
  docker compose restart argus
  ```

  (The Pi child re-reads the appended prompt at spawn, so a restart — not
  just a file copy — is required.)

- **Host workspace mount.** The `argus`/`dev` services mount
  `${HOST_WORKSPACE:-/Volumes/Projects/workspace}` read-only at
  `/host-workspace`. On non-macOS hosts set `HOST_WORKSPACE` in `.env`
  before first start; a missing host path makes Docker create an empty
  directory instead of failing, so verify with
  `docker compose exec argus ls /host-workspace` after starting.
- After an upgrade that changes the schema, migrations apply automatically
  on startup (transactional; failures leave the DB unchanged).
- Tasks that were `running` when the old container stopped are finalized as
  `interrupted` during graceful shutdown; tasks that were `queued` are
  re-enqueued after restart. `interrupted` tasks are never auto-replayed —
  resubmit them deliberately.
- Pi version upgrades require a deliberate Dockerfile change (the version is
  pinned); re-verify RPC behavior against the new Pi release afterward.

## Backup and recovery

The authoritative state is the SQLite database in the `argus-data` volume.

**Consistent online backup** (recommended):

```sh
docker compose exec argus node -e "
  const fs = require('node:fs');
  const Database = require('better-sqlite3');
  const dir = '/var/lib/argus/backups';
  fs.mkdirSync(dir, { recursive: true });
  const dest = dir + '/argus-' + new Date().toISOString().replace(/[:.]/g, '-') + '.db';
  const db = new Database('/var/lib/argus/argus.db');
  db.prepare('VACUUM INTO ?').run(dest);
  db.close();
  console.log('backup written to', dest);
"
```

(`VACUUM INTO` works on a live WAL database and produces a single
self-contained file.)

**Offline backup**: `docker compose down`, then copy the volume
(`docker run --rm -v argus-ops_argus-data:/data -v $PWD:/backup alpine
tar czf /backup/argus-data.tgz -C /data .`). Copy `argus.db` together with
its `-wal`/`-shm` sidecars if you copy while the service was running.
The `media/` subdirectory (attachment bytes) is part of the same
volume; a DB-only backup restores metadata whose files are gone, so
back up the whole volume for media. No automatic media pruning exists
(D13 open) — retention is an operator decision.

**Restore**:

```sh
docker compose down
docker run --rm -v argus-ops_argus-data:/data -v $PWD:/backup alpine \
  sh -c "cp /backup/argus-<timestamp>.db /data/argus.db && rm -f /data/argus.db-wal /data/argus.db-shm"
docker compose up -d
```

After restore, verify integrity:

```sh
docker compose exec argus node -e "
  const Database = require('better-sqlite3');
  const db = new Database('/var/lib/argus/argus.db');
  console.log(db.pragma('integrity_check', { simple: true }));
  db.close();
"
```

**WAL recovery**: WAL mode is crash-safe; SQLite recovers automatically on
the next open after an unclean shutdown. If `-wal` files accumulate or the
DB seems stale while the service is stopped, a checkpoint happens on the next
clean start. Never delete `-wal`/`-shm` sidecars while the service is
running.

## Ollama connectivity

- The container reaches Ollama at `http://host.docker.internal:11434`
  (configurable in `docker/pi-config/models.json` inside the
  `argus-pi-config` volume, and via `ARGUS_PI_PROVIDER`/`ARGUS_PI_MODEL`).
- Docker Desktop for macOS resolves `host.docker.internal` automatically;
  `compose.yaml` adds `host.docker.internal:host-gateway` so the same name
  works on Linux hosts.
- Ollama must listen on an interface reachable from the container. On
  Docker Desktop the default works; on Linux you may need
  `OLLAMA_HOST=0.0.0.0` **on the host** (an operator decision — Argus Ops
  never modifies host Ollama configuration).
- Verify from inside the container:

```sh
docker compose exec argus curl -s http://host.docker.internal:11434/api/tags
```

- If Ollama is down, the service still starts; prompts fail with clear task
  errors. The overview displays Pi process state and actual Ollama availability separately.

## Security boundaries

See [docs/security.md](security.md). Summary: non-root user, all
capabilities dropped, `no-new-privileges`, no privileged/host-network/host-PID
modes, no Docker socket or host home/Pi/SSH mounts, loopback-only API
publish, outbound-only Discord.

## Troubleshooting

| Symptom                            | Check                                                                                                                                                                                                                |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| container not healthy              | `docker compose logs argus`; config errors abort startup with a field list                                                                                                                                           |
| `invalid configuration` at startup | fix the named `ARGUS_*` variables in `.env` (see docs/configuration.md)                                                                                                                                              |
| Discord bot silent                 | allowlists (docs/discord-setup.md troubleshooting); `ARGUS_LOG_LEVEL=debug` shows denials                                                                                                                            |
| tasks fail with model errors       | Ollama reachable? model id in `models.json` + `ARGUS_PI_MODEL`? `docker compose exec argus curl .../api/tags`                                                                                                        |
| `pi restart attempts exhausted`    | Pi keeps crashing; inspect stderr lines in logs; check agent dir/workspace permissions                                                                                                                               |
| API unreachable from host          | compose publish is `${ARGUS_API_BIND:-127.0.0.1}:${ARGUS_API_HOST_PORT:-8090}:8090`; curl the bound address, e.g. `curl http://127.0.0.1:18090/v1/health` on this machine or the LAN IP when `ARGUS_API_BIND` is set |
| 401 from API                       | `ARGUS_API_TOKEN` is set; send `Authorization: Bearer <token>`                                                                                                                                                       |

## Resource notes

- The workload is I/O- and latency-bound (agent inference on the host);
  the container itself is lightweight. No CPU/GPU resources are requested in
  Compose; inference happens in the host Ollama.
- Logs go to stdout (JSON) and are collected by the Docker log driver;
  configure log rotation per your Docker daemon defaults if desired.

## Private ingress and TLS (2.0, task 02.4)

The production contract is private by default:

- The API is published on exactly one configured interface
  (`${ARGUS_API_BIND:-127.0.0.1}:${ARGUS_API_HOST_PORT:-8090}:8090`; 18090 on this machine). Wildcard publishing
  (`0.0.0.0`), host networking, and privileged mode are forbidden
  and guarded by `test/ingress-hygiene.test.ts`.
- In `ARGUS_AUTH_MODE=v2` (ADR-0028), browser access requires a
  hashed session cookie plus CSRF on mutations; the legacy API
  bearer token is not a fallback. Legacy mode remains
  loopback/API-token only.
- The server emits `Content-Security-Policy: default-src 'self'`,
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and
  no CORS headers (same-origin only).
- TLS for remote access and the existing VPN are managed independently by the owner.
  Argus defaults to a single loopback publish and does not expose public or internal service ports.
- Secret hygiene: `.env` is never committed or copied into the
  image (`.gitignore`/`.dockerignore` exclude it; `!.env.example`
  only). Test/dev runs use only the synthetic `docker/test.env`
  via `scripts/verify.sh` / `scripts/dev.sh` (task 00.0).

## Worker smoke (synthetic, Phase 3)

The `pi-worker` and `pi-relay` services are profile-gated
(`--profile bridge`) and disabled by default. Smoke-test them
only with synthetic fixtures:

```sh
docker compose --profile bridge build pi-worker pi-relay
docker compose --profile bridge up -d pi-worker pi-relay
docker compose --profile bridge ps   # verify no host ports published
docker compose --profile bridge down
```

Limitations: the worker currently runs a fake Pi process
(`FakePiProcess`); real Pi execution requires the shared-profile
mount fixture (03.7) and the profile gate (04.8). Do not mount
the owner's real Pi profile into these services until 03.7/04.8
pass. The control plane never exposes the worker or relay on a
host port.

## Profile ownership lifecycle (Phase 4, task 04.8)

Live profile access is disabled. Ownership is journaled in
Argus (`released` / `browser` / `cli` / `uncertain`) with a
monotonic epoch and a cooperative fence; dispatch requires
both to agree. Release stops accepting work, drains the
worker Pi child, and only then marks ownership released —
an interrupted release stays `uncertain` until explicit
reconciliation. Never auto-acquire after restart. The CLI
handoff helper and real fence arrive in 04.8a.

## Direct Caddy access

For this Mac use all three files for any deployment that recreates the API. Omitting the last overlay removes the direct Caddy listener. Use the existing ignored native env file with `ARGUS_CADDY_LAN_IP` set to the Mac's specific LAN IPv4 address and `argus.home.arpa` included in `ARGUS_API_ALLOWED_HOSTS`. Never use a wildcard address. The optional overlay leaves host loopback port 18090 (default 8090) intact.

```sh
docker compose --env-file docker/native.env -f compose.yaml -f compose.native.yaml -f compose.caddy.yaml --profile bridge up -d --build
```

The Dell connects to Mac TCP 18443. Container port 8443 requires the dedicated client certificate. No browser secret or SSH tunnel is used. Keep Docker allowed by the Mac firewall. “Block all incoming connections” prevents the direct connection even when Docker appears allowed. Check local and HTTPS `/v1/overview` after deployment. See [ADR-0031](decisions/ADR-0031-direct-caddy-ingress.md).

For initial provisioning or renewal generate a separate self-signed P-256 certificate on each endpoint with OpenSSL. On the Mac use the private `caddy` subdirectory of `ARGUS_NATIVE_CERTS_DIR` with `server.key`, `server.crt`, DNS SAN `argus.home.arpa`, serverAuth and CA false. On the Dell use the Caddy deployment's private `.argus` directory with `client.key`, `client.crt`, clientAuth and CA false. Exchange only the public certificates via the trusted management connection. Restrict key access to each service and its owner. Renew before 2029-04-06 for the initial pair. Recreate the API and force Caddy to reload its TLS files. Confirm a direct request without a client certificate still fails and HTTPS through the Dell works. For local-only rollback omit the final overlay and recreate the API. Leave the loopback bind and worker intact.
