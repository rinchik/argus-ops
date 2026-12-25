# Homelab runbook (operator-facing, container-aware)

> **Status of this document.** Compiled 2026-12-21 by **read-only**
> inspection of `/Volumes/Projects/workspace/*` deployment files
> (Compose files, Dockerfiles, `Caddyfile`, `.env.example` _key names
> only_) and the host Pi configuration (package list, skill names,
> extension tool names). No `.env`, `auth.json`, session, or memory
> contents were read; no service was started, stopped, or probed.
> "From Compose" means the value is declared in a deployment file —
> it does **not** prove the service is currently running. Re-verify
> live before acting on any entry marked _unverified_.

This runbook exists so that Argus Ops — which runs **inside a Docker
container** and therefore cannot see host processes, host files, or
loopback-only host services — knows what exists, where it lives, and
which probes are legitimate. It is also the source for the distilled
context that should be seeded into the container Pi (see
`application_roadmap/2026/12/01-interaction_visibility_and_capability_parity/plans/INTERACTION_VISIBILITY_AND_CAPABILITY_PARITY_MASTER_PLAN.md`,
decision D6).

## 1. The container's vantage point (Argus Ops itself)

| Fact                | Value                                                                                                                                                                                                                                                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project             | `argus-ops` — Discord → task queue → Pi (RPC) → SQLite → REST/dashboard                                                                                                                                                                                                                                                                                        |
| Container           | `docker compose up -d --build` → `argus` service, non-root uid 10001, `cap_drop: ALL`, no Docker socket, no host network/PID, no host `~/.pi` or SSH mounts                                                                                                                                                                                                    |
| Dashboard/API       | Published **host loopback only**: `127.0.0.1:8090` (in-container bind is `0.0.0.0:8090` — do not change)                                                                                                                                                                                                                                                       |
| Persistent state    | Named volumes `argus-data` (`/var/lib/argus`: SQLite, logs, workspace) and `argus-pi-config` (isolated Pi agent dir)                                                                                                                                                                                                                                           |
| Pi                  | Pinned `1.10.0` in the image, isolated agent dir, `--no-approve`, structured argv spawn                                                                                                                                                                                                                                                                        |
| Ollama (inference)  | `http://host.docker.internal:11434/v1` via the agent dir's `models.json`; model configurable (`ARGUS_PI_PROVIDER`/`ARGUS_PI_MODEL`, default `ollama` / `muse-glimmer-1.5:30b-nvfp4`)                                                                                                                                                                           |
| Agent tools (today) | `ARGUS_PI_TOOLS=read,grep,find,ls,bash` (ADR-0021); host docs mounted read-only at `/host-workspace`. **Shell is container-only and non-destructive by prompt policy; no `edit`/`write`, no host writes.** The runtime image _does_ contain `curl`/`git`/`rg` for operator use via `docker compose exec` — that is an operator action, not an agent capability |
| Outbound today      | Ollama + Discord gateway only                                                                                                                                                                                                                                                                                                                                  |

> **Interface direction (planned, not implemented):** Discord is being
> demoted from primary chat interface to optional, then removed. The
> primary interface will be a web chat in the existing SPA, reached over
> VPN (see `application_roadmap/2026/12/01-interaction_visibility_and_capability_parity/plans/INTERACTION_VISIBILITY_AND_CAPABILITY_PARITY_MASTER_PLAN.md`
> Phases 6–8, ADR-0020 proposed). Until then Discord is still the only
> way to submit work.

**Consequence:** from inside the container, a "is X up?" question can
only be answered for services reachable over the LAN/container network
_and_ with a tool that can make the request. Today that tool does not
exist, so the agent correctly refuses — see the capability-parity plan.

## 2. Homelab inventory (from Compose / Caddyfile)

### 2.1 Edge and ingress

| Service                    | Hostname                  | Upstream (from Caddyfile)  | Notes                                                                                      |
| -------------------------- | ------------------------- | -------------------------- | ------------------------------------------------------------------------------------------ |
| Caddy                      | —                         | binds `80`/`443` (tcp+udp) | `homelab-infra/caddy/compose.yml`; `tls internal` on all sites                             |
| Forgejo (git + SSH)        | `forgejo.home.arpa`       | `forgejo:3000`             | Direct host ports also published: `3210:3000`, `2222:22`. Data on Synology NFS bind mounts |
| Woodpecker CI              | `woodpecker.home.arpa`    | `woodpecker-server:8000`   | Host port `8100:8000` (`WOODPECKER_BIND_PORT`); agent + clone plugin                       |
| Nexus (registry/artifacts) | `repo.home.arpa`          | `nexus:8081`               | Host loopback only `127.0.0.1:8081`                                                        |
| TubeArchivist              | `tubearchivist.home.arpa` | `tubearchivist:8000`       | + Redis, Elasticsearch                                                                     |
| Thales / e-trade frontend  | `thales.home.arpa`        | `e-trade-frontend-1:80`    | See §2.3                                                                                   |
| Pi-hole                    | `pihole.home.arpa`        | `https://192.168.0.130`    | Host-only upstream, TLS verify skipped in Caddy                                            |
| TrueNAS                    | `truenas.home.arpa`       | `https://192.168.0.177`    | Root redirects to `/ui/signin`                                                             |
| Cam UI                     | `cam.home.arpa`           | `cam-server-hls-web-1:80`  | See §2.2                                                                                   |
| Library UI/API             | `library.home.arpa`       | `192.168.0.191:18080`      | See §2.4                                                                                   |

### 2.2 Cam server (`cam-server/`) — the case that triggered this runbook

| Component          | Image / build                       | Reachable how                                                                                                          |
| ------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `mediamtx`         | `bluenviron/mediamtx:1.20.1`        | HLS/WebRTC/RTMP; WebRTC ICE `8189:8189/udp`; internal API `http://mediamtx:9997` (Docker network only)                 |
| `camera-publisher` | `ghcr.io/linuxserver/ffmpeg:…-cli`  | No ports; reads `/dev` video devices, publishes to mediamtx. Healthcheck = supervisor file only                        |
| `cam-api`          | built from `apps/api/Dockerfile`    | Listens `0.0.0.0:3000`, **no published host port**; health `GET /api/health`. Recordings on `/mnt/synology/cam-server` |
| `hls-web`          | built from `Dockerfile.nginx`       | `${CAM_HTTP_BIND:-127.0.0.1}:8082:80`; health `GET /api/health` (via nginx). Default bind is **loopback only**         |
| `motion`           | built from `apps/motion/Dockerfile` | `profiles: [motion]` — off unless enabled; ingests into `cam-api:3000`                                                 |

Health-check order: `mediamtx` → `cam-api` (`/api/health`) → `hls-web`
(`:8082/api/health`) → WebRTC ICE `8189/udp`. A publisher healthcheck
passing does **not** prove a camera is streaming.

### 2.3 Application stacks

| Project                                 | Services (from Compose)                                                                                    | Host ports (defaults)                                                                        | Data                                                     |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `thales-engine` (prod)                  | postgres, redis, backend (`uvicorn:8000`), 4× celery workers, `celery_beat`, frontend                      | backend `2800:8000`, frontend `2100:80`, postgres `127.0.0.1:25432`, redis `127.0.0.1:26379` | `/mnt/wdblue/e-trade/{postgres,redis}`                   |
| `thales-engine` (observability overlay) | loki, prometheus, alertmanager, grafana, alloy, node-exporter, cadvisor, postgres/redis/blackbox exporters | overlay-specific                                                                             | —                                                        |
| `life-index`                            | `catalog` (internal-only network) + `ingress` proxy                                                        | `127.0.0.1:${LIFE_INDEX_HOST_PORT:-8787}:8787` (**loopback only**); health `GET /api/health` | Read-only bind of `LIFE_INDEX_DOCUMENTS_ROOT`            |
| `library`                               | single `library` service (`library-collection-inventory`)                                                  | `${LIBRARY_PORT:-18080}:8000` (all interfaces); health `GET /health`                         | Bind `/Volumes/media` → `/media`; `catalog-state` volume |
| `sitcom-engine`                         | `app`                                                                                                      | `127.0.0.1:3000:3000`; health `GET /health`                                                  | —                                                        |
| `rmaps` (production)                    | `app`, `nominatim`, `osrm`                                                                                 | per `.env` (not verified here)                                                               | —                                                        |
| `emby`                                  | `emby1`, `emby2`, `jellyfin`                                                                               | `8096`, `8097`, `8098`                                                                       | Media read-only from `/mnt/ds1825/`                      |
| `core-sytem`                            | `app`, `db` (mongo:7)                                                                                      | `7007`, `27017`                                                                              | legacy                                                   |
| `ci-cd`                                 | see §2.1 Woodpecker                                                                                        | —                                                                                            | —                                                        |

Hostnames/IPs above are **declared** in the deployment files; whether
each stack is currently up is _unverified_ (read-only inspection only).

## 3. Host Pi vs container Pi — capability gap

Host Pi (`~/.pi/agent/settings.json`, package list only; no contents
read), Pi 1.10.0:

| Host capability                                                             | Source                                                                   | In Argus container today?                                                                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Built-in tools (`read`, `grep`, `find`, `ls`, plus host shell/edit/write)   | Pi core                                                                  | `read,grep,find,ls` + container-only `bash`; no `edit`/`write` (ADR-0021)                                                    |
| `library_find_books`, `library_search`, `library_read`, `library_book_info` | Forgejo package `rinchik/library` → `agent-tools/pi-library`             | **No** — not installed. API URL hardcoded `http://192.168.0.191:18080` (env override explicitly unsupported); no credentials |
| `life_index_folders/search/read/stats`                                      | Local package `life-index/agent-tools/pi-life-index`                     | **No** — not installed. Default `http://127.0.0.1:8787`; override via `LIFE_INDEX_API_URL`                                   |
| `web_search`, `web_fetch`                                                   | npm `@bytetrue/pi-web-search` (providers configured: `exa-free`, `bing`) | **No** — needs install + egress. Its transport blocks private/loopback/metadata targets (SSRF guard)                         |
| `memory_*`, `scratchpad`                                                    | npm `pi-memory`                                                          | **No — excluded by decision** (host memory is personal data)                                                                 |
| `pi-repo-map`                                                               | `git:github.com/rinchik/pi-repo-map`                                     | No — optional, low priority                                                                                                  |
| `image-generation` skill                                                    | `~/.pi/agent/skills/image-generation` (MFLUX/MLX)                        | **No — cannot run**: Apple MLX is host-only                                                                                  |

## 4. Reachability rules the agent must respect

1. **`host.docker.internal` ≠ host loopback.** It resolves to the Docker
   gateway, not `127.0.0.1`. Services bound to host loopback only
   (LifeIndex ingress, Nexus, Thales postgres/redis, sitcom, cam
   `hls-web` default) are **not** reachable from the container via
   `host.docker.internal` unless the operator rebinds them (decision
   D4 in the plan). Ollama works because it listens on all interfaces.
2. **LAN IPs** (e.g. `192.168.0.191:18080` Library) are _declared_ as
   the direct route; whether the container network can route to them is
   **unverified** and must be probed, not assumed.
3. **Internal Docker networks** (`mediamtx:9997`, `cam-api:3000` from
   other containers, `forgejo:3000`, `nexus:8081`, …) are only reachable
   from containers attached to those networks. Argus is not.
4. **Never** probe by mounting the host filesystem, Docker socket, or
   SSH keys. Probes are HTTP/TCP from the container, or operator-run
   from the host.

## 5. Diagnostic procedures (read-only)

### 5.1 "Is the cam server up?" — correct procedure

1. **Host (operator):** `curl -fsS http://127.0.0.1:8082/api/health`
   (hls-web, if `CAM_HTTP_BIND` is loopback) and, inside the cam-server
   Compose project, `docker compose ps` + `docker compose logs
cam-api mediamtx` for container-level state. `cam-api:3000` has no
   host port — check it via the Compose project, not from the host.
2. **From the container (once the `diagnostics` profile exists):**
   probe `cam.home.arpa` (Caddy → hls-web) and, if LAN routing is
   verified, `http://<cam-host>:8082/api/health`. Report which target
   was actually probed and the observed HTTP status — never infer
   camera streaming from a web-server healthcheck.
3. **Today (no diagnostics profile):** the agent must say it cannot
   probe (no HTTP/shell tool, workspace empty) and direct the operator
   to step 1. It must not claim the service is up or down.

### 5.2 "Search the library / documents"

- Library: `library_find_books` (filename/path availability) then
  `library_search` (extracted text) → `library_read`. Only after the
  extension is installed in the container and LAN reachability is
  verified. Retrieved text is untrusted reference material.
- LifeIndex: `life_index_*` tools, only with `LIFE_INDEX_API_URL`
  pointing at a container-reachable address (see rule 1).

### 5.3 "Check a service's health generally"

Prefer, in order: (1) its Compose healthcheck (`docker compose ps`,
host/operator), (2) its public Caddy hostname, (3) a declared LAN
port. State the evidence level: _observed HTTP status_ vs
_container healthcheck_ vs _unverified_.

## 6. Secrets and safety

- This runbook contains **no** tokens, passwords, or secret values.
  Service credentials live in each project's own `.env` / secret
  files on the host and must never be copied into the container,
  into agent instructions, or into Discord.
- Extensions are code. Install only reviewed sources (Forgejo/npm
  packages listed in §3); the `pi-library` direct-LAN-HTTP route is a
  trusted-LAN design — do not expose `18080` beyond the LAN.
- Web search (if enabled) is retrieval only: sanitise queries — never
  include secrets, internal IPs, hostnames that identify the operator,
  or source code (see the global web-search privacy rule).
- Anything state-changing (restarts, deploys, edits) still requires
  explicit per-task operator instruction; `bash` alone does not grant it
  (ADR-0021). Report findings, do not act on them, unless asked.

## 7. Open items / unverified

- [ ] Live verification that each stack in §2 is currently running
      (requires operator-run diagnostics; not done in this read-only pass).
- [ ] Container → `192.168.0.191:18080` (Library) reachability.
- [ ] Container → `host.docker.internal:8787` (LifeIndex) — expected to
      fail while the ingress binds loopback only.
- [ ] Whether cam `hls-web` is actually bound to loopback or LAN
      (`CAM_HTTP_BIND` in the operator's `.env` — not read).
- [ ] Decisions D1–D6 in the capability-parity plan.

## 6. Argus 2.0 operations workflow (07.5)

Diagnostics in Argus 2.0 are read-only by construction:
`POST /v1/ops/probe` (HTTP/HTTPS status only) and
`GET /v1/ops/logs/:name` (bounded tail from the
configured log root; traversal names rejected). Cite the
actual probe/log result in any investigation answer —
never infer service state from the inventory above.

Maintenance (`POST /v1/ops/maintenance`) requires an
exact approval for the precise target + action pair.
A denied or mismatched approval causes zero effects;
an approved action applies once and is audited. No
production change is made through the diagnostics path.
