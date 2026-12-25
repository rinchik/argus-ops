# ADR-0023: LAN publishing on a single interface IP (token + Host allowlist)

> **2.0 direction:** [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) clarifies and revises
> the relevant parts of this decision for the planned shared-profile Compose / VPN-only architecture. The
> historical decision and implemented 1.x behavior are preserved below.

- Status: **accepted** (2026-12-25). LAN access only; VPN publishing is
  the same mechanism with the VPN interface IP, not yet enabled.
- Related: ADR-0020 (web chat over VPN, D8), ADR-0015 (same-origin
  dashboard), ADR-0017 (config simplification).

## Context

The API was loopback-only by Compose publish (`127.0.0.1:8090:8090`),
so the dashboard/API were unreachable from any other device even on
the same LAN. The operator wants LAN access from the Mac mini host
(VPN later, Discord deprecation later — neither is part of this
change). The in-container bind `0.0.0.0:8090` is a Docker-forwarding
requirement, not host exposure; host exposure is decided solely by
the Compose publish.

## Decision

1. **Single interface IP, never `0.0.0.0`.** The `argus` publish is
   `${ARGUS_API_BIND:-127.0.0.1}:8090:8090`. Setting `ARGUS_API_BIND`
   to the host's LAN address (e.g. `192.168.0.102`) exposes the API
   on that interface only. `0.0.0.0` remains forbidden (ADR-0020 D8):
   it would also listen on VPN, bridge, and any future interface.
   A specific IP fails closed if the address changes (DHCP) — reserve
   or statically assign the address.
2. **Token required off-loopback.** Unchanged server behaviour: a
   non-loopback request with no `ARGUS_API_TOKEN` configured is `401`
   (fail closed). LAN publishing therefore requires a token; the
   dashboard operator stores it in `localStorage` (`argus.apiToken`)
   and every `/v1/*` call except `/v1/health` sends it as a bearer.
3. **Host allowlist wired up.** `ARGUS_API_ALLOWED_HOSTS` (csv) is
   parsed into `ApiConfig.allowedHosts` and passed to
   `createApiServer` from `app.ts` (previously the option existed but
   was never populated, so any non-loopback `Host` got `421`). Loopback
   names are always allowed; the publish IP (or a DNS name for it)
   must be listed here.
4. **Hidden from the outside world** is by construction, not by
   hope: no router port forwarding, no `0.0.0.0` publish, and the
   macOS Application Firewall is on. The API is plain HTTP — the
   token is only as safe as the LAN/VPN trust boundary; do not
   forward it to the internet without TLS termination in front.

## Consequences

- Default behaviour is unchanged (loopback, no token, loopback Host
  names). LAN exposure is an explicit three-variable operator
  decision in `.env`.
- Loopback access is replaced, not added: binding `192.168.0.102`
  means `127.0.0.1:8090` no longer answers; use the LAN IP locally
  too (or add a second publish entry if both are wanted).
- Discord, its token/allowlists, and Phase 8 deprecation are
  untouched by this decision.
- When the VPN is ready, set `ARGUS_API_BIND` to the VPN interface
  IP and add it to `ARGUS_API_ALLOWED_HOSTS` — no code change.

## Alternatives considered

- **`0.0.0.0` publish + token**: simplest, but listens on every
  interface including VPN/bridge; rejected per D8.
- **Keep loopback, SSH/VPN port-forward only**: no LAN access, which
  is what was requested; rejected for now.
- **Binding the whole `192.168.0.0/24`**: Compose publishes a single
  host address, not a CIDR; the specific IP is the closest
  fail-closed equivalent.
