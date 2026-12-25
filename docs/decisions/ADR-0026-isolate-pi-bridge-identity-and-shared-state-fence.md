# ADR-0026: Isolate bridge identity and coordinate shared profile ownership

- Status: **accepted architecture refinement, implementation pending** (2026-12-25).
- Related: [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md), [ADR-0024](ADR-0024-native-pi-integration-and-reviewed-pi-web.md).
- Review: [2.0 plan gap review](../../application_roadmap/2026/12/02-argus_ops_2_0/plans/PLAN_GAP_REVIEW_2026_12_25.md).

## Context

A Compose secret mounted into a worker is not inherently inaccessible to subprocesses that run with
that worker's user/OS authority. The Pi process and its existing extension code have sensitive
shared profile access, so it must not receive the credential that authorizes a peer to the Argus
control-plane bridge. The previous design also had a controller ownership record and optional manual
handoff without specifying a cross-host/VM coordination contract. Neither an in-container process
list nor a Docker Desktop filesystem timestamp is sufficient to establish exclusive CLI use.

## Decisions

1. Use a small `pi-relay` Compose service separate from the profile-bearing `pi-worker`. Relay holds
   the bridge mTLS client identity and the distinct execution-channel client identity. It initiates
   authenticated command/event polling to Argus and authenticated typed requests to the worker.
   It has no profile mounts, arbitrary shell execution, public port or generic forwarding/proxy.
   Worker receives only an execution-channel server identity and public CA/trust configuration,
   not relay client keys, browser secrets or controller credentials. Use separate CA/role/EKU and
   fingerprint allowlists for bridge and execution channel. Worker listens on a dedicated internal
   network only, validates relay identity and dispatch/epoch/policy scope before command handling.
   Relay must not listen for calls on that network; it consumes responses/stream events only on its
   initiated channel, validates and associates them with assigned commands/leases. Never make an
   unauthenticated internal worker endpoint accessible to Pi-generated Bash. Gate every typed
   worker operation. No worker enrollment, arbitrary `/exec`, callback URL, or arbitrary forwarding
   is exposed there. Worker events are observations from its execution domain, not proof of
   authorization or OS integrity. Certificates cannot authorize a different role or direction.
2. Worker has explicit scoped shared-state/resource mounts and only dedicated internal worker and
   egress networks. A separate reviewed egress gateway accepts narrow route/method/target/model
   contracts for existing local services. No proxy `CONNECT`, arbitrary target URLs or credentials
   from the controller; direct network bypass must be tested. Existing infrastructure tool access is
   explicitly scoped. No host-side development dependency, daemon or native Argus runtime.
3. Use a small **cooperative ownership fence** outside the Pi profile but explicitly shared with the
   worker and the host CLI handoff helper, with atomic acquisition verified on the actual selected
   Docker Desktop file-sharing mode. A durable control-plane journal records transitions and epochs;
   it is not a second independent lock authority. A fence/journal mismatch, missing/invalid fence
   for claimed ownership, stale process or unclear shutdown becomes `uncertain`, with no automatic
   lock break, stale lease takeover or profile access. Worker may access mutable profile only after
   both admission and matching ownership token. The helper does not create a host service or modify
   Pi settings; it uses existing shell, Compose and host Pi, confirms a clean browser release before
   CLI use, holds ownership until CLI and profile consumers are closed, and refuses uncertain state.
   Unwrapped CLI uses explicit stop/release, ownership confirmation and reacquire. Direct concurrent
   uncoordinated CLI use is outside the cooperative guarantee. All memory storage still requires
   independent format/locking/close/reopen evidence; a fence cannot make an incompatible DB safe.

## Consequences

- A narrowly scoped extra container and internal authenticated hop are necessary to keep the bridge
  credential out of the profile-bearing tool process's filesystem/process domain. The worker remains
  trusted to mediate its own tools and events; arbitrary enabled extension code can still misuse
  its allowed data or falsify worker-local observations. Document this remaining trust and enforce
  credential/mount/network boundaries outside that process. Do not claim same-UID process isolation
  within a container or trust protection based solely on environment scrubbing.
- CLI/browser transition is deterministic and auditable, with no attempt to detect every process via
  a container PID list. If atomic fence semantics or memory store compatibility cannot be verified,
  require the stopped-worker/manual path or block live attachment. No real-profile data writes or
  host configuration edits are carried out by this ADR.
- The existing Compose deployment remains the sole runtime/build/test environment. The original
  private ingress, local-only inference, audited Pi Web adoption, data preservation and Discord
  retirement requirements remain in force.
