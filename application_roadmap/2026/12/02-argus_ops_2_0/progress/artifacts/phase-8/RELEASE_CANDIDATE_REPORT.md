# Argus Ops 2.0 — Release candidate qualification report (08.5)

State: **not a go/no-go decision.** This consolidates
synthetic evidence only. Live-only items below block any
production cutover.

## Evidence (synthetic, full gate green)

- Backend: 321 passed / 6 skipped; web: 47 passed;
  runner (worker+relay+egress): 55 passed.
- Phase 0: baseline, native inventory, compatibility
  spike (bidirectional synthetic session round-trip),
  donor intake ADR-0027.
- Phases 1–6: mock shell, v2 auth, bridge/worker/egress,
  safety gates, live sessions/chat/resources, UX parity
  with explicit gaps (docs/parity/phase-6-extension-parity.md).
- Phase 7: migration preservation (v2→v9), analytics
  dedup, dashboard, native history, read-only ops.
- Phase 8: supply-chain audit (08.1), attack surface
  (08.2), failure/capacity (08.3), rollback rehearsal
  (08.4, in-process).

## Live-only items (blockers)

- **V02 / F18**: real profile mount and memory-store
  parity — memory engine/format still unproven (00.2,
  04.9). Owner test required in 09.3.
- **Actual resource parity**: extension/tool compatibility
  against the owner's real profile; no real profile data
  was ever loaded into tests.
- **Live CLI ↔ browser round-trip** against the real
  profile (04.9 proved native JSONL only).
- **Browser screenshots** (desktop/mobile): Firefox
  sandbox blocks headless capture in this environment.
- **Compose pilot rollback** with old image + media
  (08.4 in-process rehearsal only).
- **Discord removal** still pending (final phase).
- **Pi version drift**: host 1.11.0 vs container pin 1.10.0.

## Residual risks

- Same-user extension code runs with worker authority
  (04.6/04.7); restrict mounts and egress (04.4).
- Docker Desktop fence atomicity unproven live (04.8a).
- No offline rebuild proof; registry access assumed.
- Unsigned upstream tag (00.3); no auto-sync policy stands.

## Delivery checks pending (08.6)

Clean-checkout Compose build/start, private ingress
verification from VPN and non-VPN clients, and the
final go/no-go decision. None of these are claimed here.

## Delivery decision (08.6)

- **Synthetic delivery: GO.** `worker`, `relay`, and
  `egress` images build from a clean checkout
  (`docker build --target worker|relay|egress`, exit 0)
  and run disabled by default. The isolated full gate
  passes end-to-end (backend 321/6 skipped, web 47,
  runner 55). No host installs or real mounts were used.
- **Production cutover: NO-GO.** Live-only blockers
  above remain: memory-store engine proof, live CLI
  round-trip, VPN/private-ingress verification, browser
  screenshot evidence, and Discord removal. Revisit
  only after those are proven with the owner's approval.
