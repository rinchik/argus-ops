# ADR-0006: Pin Pi 1.10.0 in the image; isolated agent directory

> **2.0 direction:** [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) clarifies and revises
> the relevant parts of this decision for the planned shared-profile Compose / VPN-only architecture. The
> historical decision and implemented 1.x behavior are preserved below.

- Status: accepted
- Date: 2026-12-20

## Context

Argus Ops depends on the Pi coding agent's RPC mode. The host has its own Pi
installation (used by the operator's own agents). The brief requires the
containerized Pi to be independent of the host Pi: no mounting or modifying
the host Pi configuration directory, and a pinned version.

## Decision

- The Dockerfile installs `@earendil-works/pi-coding-agent@1.10.0` globally
  inside the image (`npm install -g --ignore-scripts`). The version is pinned
  exactly; upgrades are deliberate image changes.
- The container gets its own Pi agent directory (`/var/lib/argus/pi-config`,
  a named volume) containing `models.json`, `agent-instructions.md`, and a
  `skills/` directory. It is seeded from the image on first use and persists
  independently of image rebuilds.
- No host path is mounted into the container; the host Pi config
  (`~/.pi`) is never referenced.

## Consequences

- Reproducible: the same image always runs the same Pi version.
- Isolation: operator host Pi settings cannot leak into or affect Argus Ops.
- Cost: Pi version upgrades require an image rebuild and re-verification of
  RPC behavior against the new version (documented in docs/deployment.md).
