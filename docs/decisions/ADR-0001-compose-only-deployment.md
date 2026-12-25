# ADR-0001: Docker Compose as the sole deployment and lifecycle mechanism

> **2.0 direction:** [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) clarifies and revises
> the relevant parts of this decision for the planned shared-profile Compose / VPN-only architecture. The
> historical decision and implemented 1.x behavior are preserved below.

- Status: accepted
- Date: 2026-12-20
- Deciders: project owner + agent (Qwen4 / pi)

## Context

The original project brief contemplated a macOS launchd-managed host process.
The containerization addendum later established that Docker + Docker Compose
must be the _only_ host prerequisites: no host Node.js, npm, Python, SQLite
tooling, or compilers, and no launchd/systemd unit files for the baseline.
The host is a macOS Apple Silicon Mac mini (M4 Pro, 64 GB) with an existing
native Ollama and a self-hosted Forgejo.

## Decision

Docker Compose is the single mechanism for building, running, testing, and
upgrading Argus Ops. All development and verification workflows (test,
typecheck, lint, build) run inside containers via Compose profiles. No
launchd or systemd units are created. The production service is started with
`docker compose up -d --build`; dev and test workflows use `--profile dev`
and `--profile test`.

## Consequences

- Positive: reproducible builds; the only host prerequisite is Docker; the
  container bundles Node.js, a pinned Pi coding agent, diagnostics tooling,
  and system libraries; upgrades are image swaps with durable volumes.
- Negative: a slightly heavier operational surface than a bare process (image
  builds, volume management). Documentation must cover backup/recovery of
  named volumes instead of a data directory.
- The launchd idea is preserved only as a documented _future_ option
  (docs/roadmap.md), never as baseline behavior.
