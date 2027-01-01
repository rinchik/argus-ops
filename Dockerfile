# syntax=docker/dockerfile:1
#
# Argus Ops — multi-stage build.
# Targets: deps -> build (production), dev (compose dev/test profiles),
# runtime (production image). Native arm64 (Apple Silicon) and amd64.

# ---- dependencies (all npm deps incl. dev) ----------------------------------
FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ---- compile -----------------------------------------------------------------
FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY shared/runner-protocol/package.json shared/runner-protocol/package-lock.json shared/runner-protocol/tsconfig.json ./shared/runner-protocol/
COPY src ./src
COPY shared/runner-protocol/src ./shared/runner-protocol/src
RUN npm run build

# ---- dashboard (React/Vite) ---------------------------------------------------
FROM node:24-bookworm-slim AS web-deps
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts && npm cache clean --force

FROM web-deps AS web-build
COPY web ./
RUN npm run build

# ---- development / test environment -----------------------------------------
FROM deps AS dev
WORKDIR /app
# git for the worker git-service tests (06.4); worker image
# already installs it the same way. util-linux retained for
# other diagnostics; python3 runs the reviewed PTY bridge
# (worker/pty/terminal-pty.py) used by terminal tests.
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash git util-linux python3 \
  && rm -rf /var/lib/apt/lists/*
# Pi pin (09.1a1): @earendil-works/pi-coding-agent@1.12.0, the latest
# stable security-patched release (fixes GHSA-rfgr-cjwv-66j6).
# Tarball integrity (npm registry, recorded 2026-12-27):
# sha512-DI7YaoRnLoudJD1Foj+eN1aqTuXowMkM8Biix+IAstlSNPOMSdcESqQO8/YGLenf/JZOBzt5Cgc4FZs+ZANtXQ==
# Exact version only; --ignore-scripts; no `latest`, no auto-update.
# Real Pi installation (same pinned version as the runtime image) so
# integration tests gated on ARGUS_INTEGRATION_TESTS can run against the
# actual agent instead of the mock fixture.
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.12.0 \
  && npm cache clean --force
COPY . .
# Dashboard dependencies for frontend dev/test inside the container.
RUN npm ci --prefix web --ignore-scripts && npm cache clean --force
# Same runtime layout defaults as the production image so dev/test behave
# like prod (paths only; the production user hardening lives in runtime).
COPY docker/pi-config /opt/argus/pi-config-default
COPY docker/workspace-default /opt/argus/workspace-default
RUN mkdir -p /var/lib/argus/pi-config /var/lib/argus/workspace /var/lib/argus/logs /var/lib/argus/artifacts \
  && cp -r /opt/argus/pi-config-default/. /var/lib/argus/pi-config/ \
  && cp -r /opt/argus/workspace-default/. /var/lib/argus/workspace/
# Only the operator model choice is baked in; every other setting is a
# constant or derived in src/config (see docs/configuration.md, ADR-0017).
ENV NODE_ENV=development \
    HOME=/var/lib/argus \
    ARGUS_PI_PROVIDER=ollama \
    ARGUS_PI_MODEL=muse-glimmer-1.5:30b-nvfp4
CMD ["npm", "run", "dev"]

# ---- Pi worker (Phase 3) ----------------------------------------------------
# Pure-TS worker + pinned Linux Pi runtime. No profile mount: the
# worker receives only the scoped mounts defined by its Compose
# service (03.2a). Non-root, capabilities are dropped in Compose.
FROM node:24-bookworm-slim AS worker-build
WORKDIR /app
COPY worker/package.json worker/package-lock.json ./worker/
COPY shared/runner-protocol/package.json shared/runner-protocol/package-lock.json shared/runner-protocol/tsconfig.json ./shared/runner-protocol/
RUN npm --prefix worker ci --ignore-scripts && npm --prefix shared/runner-protocol ci --ignore-scripts && npm cache clean --force
COPY worker/tsconfig.json ./worker/
COPY worker/src ./worker/src
COPY shared/runner-protocol/src ./shared/runner-protocol/src
RUN npm --prefix shared/runner-protocol run build && npm --prefix worker run build

FROM node:24-bookworm-slim AS worker
ENV NODE_ENV=production
# Pinned, image-reviewed OpenSSH client (09.0a).
# Only the worker stage receives it.
ARG OPENSSH_CLIENT_VERSION=1:9.2p1-2+deb12u10
RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl git iproute2 iputils-ping python3 ripgrep util-linux "openssh-client=${OPENSSH_CLIENT_VERSION}" \
  && ssh -V 2>&1 | grep -q 'OpenSSH_9.2p1' \
  && ip -V && ping -V 2>&1 | head -1 \
  && python3 --version \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.12.0 \
  && npm cache clean --force
# QMD 2.8.3 (matches the host CLI): pi-memory search requires
# the `qmd` binary. Keyword search needs no model download;
# the worker-local index lives under the Pi child's HOME.
RUN npm install -g --ignore-scripts @tobilu/qmd@2.8.3 \
  && qmd --version \
  && npm cache clean --force
RUN groupadd --system --gid 10002 worker \
  && useradd --system --uid 10002 --gid worker --home-dir /var/lib/argus --create-home worker
WORKDIR /app/worker
COPY worker/package.json worker/package-lock.json ./
COPY shared/runner-protocol/package.json shared/runner-protocol/package-lock.json ../shared/runner-protocol/
RUN npm ci --omit=dev --ignore-scripts && npm --prefix ../shared/runner-protocol ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=worker-build --chown=worker:worker /app/worker/dist ./dist
COPY worker/pty/terminal-pty.py ./pty/terminal-pty.py
COPY --from=worker-build --chown=worker:worker /app/shared/runner-protocol/dist ../shared/runner-protocol/dist
USER worker
EXPOSE 8092
ENTRYPOINT ["node", "dist/main.js"]

# ---- Pi relay (Phase 3, ADR-0026) -------------------------------------------
# Credential-isolated bridge client. No profile mounts, no
# Pi runtime, no listening socket. Non-root uid 10003.
FROM node:24-bookworm-slim AS relay-build
WORKDIR /app
COPY relay/package.json relay/package-lock.json ./relay/
RUN npm --prefix relay ci --ignore-scripts && npm cache clean --force
COPY relay/tsconfig.json ./relay/
COPY relay/src ./relay/src
RUN npm --prefix relay run build

FROM node:24-bookworm-slim AS relay
ENV NODE_ENV=production
RUN groupadd --system --gid 10003 relay \
  && useradd --system --uid 10003 --gid relay --home-dir /var/lib/argus --create-home relay
WORKDIR /app/relay
COPY relay/package.json relay/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=relay-build --chown=relay:relay /app/relay/dist ./dist
USER relay
ENTRYPOINT ["node", "dist/main.js"]

# ---- Scoped egress gateway (Phase 4, task 04.4) -------------------------------
# Allowlist-only forward proxy for the worker. No host port,
# internal network only, non-root uid 10004.
FROM node:24-bookworm-slim AS egress-build
WORKDIR /app
COPY egress/package.json egress/package-lock.json ./egress/
RUN npm --prefix egress ci --ignore-scripts && npm cache clean --force
COPY egress/tsconfig.json ./egress/
COPY egress/src ./egress/src
RUN npm --prefix egress run build

FROM node:24-bookworm-slim AS egress
ENV NODE_ENV=production
RUN groupadd --system --gid 10004 egress \
  && useradd --system --uid 10004 --gid egress --home-dir /var/lib/argus --create-home egress
WORKDIR /app/egress
COPY egress/package.json egress/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=egress-build --chown=egress:egress /app/egress/dist ./dist
USER egress
ENTRYPOINT ["node", "dist/src/main.js"]

# ---- production runtime --------------------------------------------------------
FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    git \
    ripgrep \
    openssh-client \
  && rm -rf /var/lib/apt/lists/*

# Pinned Pi coding agent, fully independent of any host Pi installation.
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.12.0 \
  && npm cache clean --force

# Dedicated non-root user with its own home; no host mounts, no host Pi config.
RUN groupadd --system --gid 10001 argus \
  && useradd --system --uid 10001 --gid argus --home-dir /var/lib/argus --create-home argus

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
  && npm cache clean --force \
  && chown -R argus:argus /app/node_modules

COPY --from=build --chown=argus:argus /app/dist ./dist
COPY --from=build --chown=argus:argus /app/shared/runner-protocol/dist ./shared/runner-protocol/dist
COPY shared/runner-protocol/package.json shared/runner-protocol/package-lock.json ./shared/runner-protocol/
RUN npm --prefix shared/runner-protocol ci --omit=dev --ignore-scripts \
  && npm cache clean --force \
  && chown -R argus:argus /app/shared/runner-protocol/node_modules
# Built dashboard, served same-origin by Fastify (dist/web).
COPY --from=web-build --chown=argus:argus /app/web/dist ./dist/web

# Default Pi configuration and workspace instructions. Named volumes seeded
# from these paths on first use; rebuilding the image never touches them.
COPY --chown=argus:argus docker/pi-config /opt/argus/pi-config-default
COPY --chown=argus:argus docker/workspace-default /opt/argus/workspace-default
RUN mkdir -p /var/lib/argus/pi-config /var/lib/argus/workspace /var/lib/argus/logs /var/lib/argus/artifacts \
  && cp -r /opt/argus/pi-config-default/. /var/lib/argus/pi-config/ \
  && cp -r /opt/argus/workspace-default/. /var/lib/argus/workspace/ \
  && chown -R argus:argus /var/lib/argus

# Only the operator model choice is baked in (overridable via .env);
# every other setting is a constant or derived in src/config
# (docs/configuration.md, ADR-0017).
ENV HOME=/var/lib/argus \
    ARGUS_PI_PROVIDER=ollama \
    ARGUS_PI_MODEL=muse-glimmer-1.5:30b-nvfp4

USER argus
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8090/v1/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "dist/index.js"]