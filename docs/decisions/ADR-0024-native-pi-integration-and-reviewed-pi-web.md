# ADR-0024: Native Pi integration and independently reviewed Pi Web adoption

- Status: **partially superseded** (2026-12-25) by [ADR-0025](ADR-0025-compose-shared-pi-profile-and-cli-handoff.md). The native host runner and prohibition on scoped profile mounts are superseded; reviewed Pi Web adoption and other accepted goals remain. No implementation shipped.
- Decider: project owner.
- Roadmap: [Argus Ops 2.0](../../application_roadmap/2026/12/02-argus_ops_2_0/plans/ARGUS_OPS_2_0_MASTER_PLAN.md).

## Context

The operator wants to connect over VPN and use the same native Pi environment available at home,
including existing configuration, custom extensions, skills, actual session history, and memory. The
container-only execution model cannot deliver native macOS tool access and live profile parity. Pi
Web provides the desired interaction experience, but its entire source and dependency chain must be
treated as untrusted. Its MIT license permits independent development with notices retained.

## Decision

- Preserve Argus's Compose control plane, SQLite data, task queue, audit, and analytics. Move native
  execution to a narrowly scoped, independently reviewed macOS runner. The runner uses the owner's
  installed Pi and selected real profile in place, with Pi-native session persistence and memory.
- Permit normal Pi-managed session/memory writes and approved owner operations. Avoid duplicate or
  exported private profiles. Explicitly authorize modifications to native configuration and package
  installations as separate operator actions; use existing local model endpoints without changing
  host Ollama settings. The container never mounts the host profile, credentials, home, or Docker socket.
- Production ingress is VPN-only HTTPS plus application authentication. The independent runner
  initiates an authenticated local bridge connection; it receives typed commands from Argus, while
  browser routes mediate authorization, task state, and audit. Fail closed on disconnection, unknown
  resource/action, incompatible version, and unconfirmed high-risk operation.
- Adopt a reviewed, pinned subset of `agegr/pi-web`'s MIT source in Argus's own repository. Keep
  original notices and per-file provenance. Prefer the existing React/Vite and Fastify contracts.
  Port functional parity with explicit adapters, rewrite privileged code to Argus contracts, and
  quarantine all upstream material before inspection or sandboxed execution. Re-evaluate any feature
  blocked by a technical/security constraint and record an explicit owner decision.
- All inference stays local. Preserve the existing host profile, while exposing only approved local
  providers through Argus and technically restricting auxiliary inference and unauthorized egress.
- Remove Discord once browser replacement and migration have been verified. Retain legacy data and
  remove gateway credentials from the new deployment. Never replay interrupted tasks.

## Consequences

- This direction supersedes ADR-0001's absolute prohibition on native runtime, ADR-0006's mandatory
  isolated agent directory, and ADR-0016's exclusion of host history/memory **for the approved 2.0
  native runner**. ADR-0019's proposed container-only parity limitation is superseded. ADR-0021's
  baseline shell boundary continues for 1.x and any future isolated mode. ADR-0020's Discord removal
  becomes the required 2.0 cutover. ADR-0023's public-binding prohibition remains, with stronger
  2.0 authentication. Existing 1.x implementation and test commands retain their meaning.
- The native user account and its installed extensions constitute a powerful execution domain. Tool
  approvals and VPN access reduce exposure but cannot turn arbitrary same-user code into a complete
  OS sandbox. Review and test the actual extension inventory, keep Argus credentials out of the Pi
  environment, use explicit authorization, and document residual same-user risks before live use.
- Pi Web UI components must be decoupled from its privileged API, embedded SDK assumptions and
  session/file ownership. UI, bridge, session ownership, approvals and telemetry need integration
  tests. Independent development carries an ongoing dependency and upstream security review burden.
- The roadmap specifies delivery phases and gates, with separate implementation ADRs for final
  bridge transport, session coordination, local inference enforcement, data projection, and cutover.
  No native service, upstream import, or production change is implemented by this decision alone.

## Alternatives

- Keep a permanently isolated Pi profile: lower host exposure, but fails the requested real memory,
  session and macOS capability parity.
- Run stock Pi Web with the operator's real profile: quick to evaluate with synthetic fixtures, but
  its privileged API and release chain would bypass Argus task/authorization and audit controls.
- Fully replace Argus with the upstream backend: duplicates or loses existing task/analytics behavior
  and increases the amount of third-party privileged code needing review.

## References

- [Pi Web license](https://github.com/agegr/pi-web/blob/main/LICENSE)
- [Pi Web security advisories](https://github.com/agegr/pi-web/security/advisories)
- [Pi security guidance](https://docs.earendil.com/pi/latest/security)
