# Muse Glimmer · Resume chat recovery from current HEAD

Read `AGENTS.md`, then `application_roadmap/2026/12/04-chat_reliability_recovery/backlog/START_HERE.md`. Execute the remaining work in one run. Preserve the existing local commits through `887574e` and the verifier cleanup. The earlier review of `88866ed` is historical. Reuse good evidence and skip reimplementing working features.

**First fix chat settlement.** Reproduce a delayed reply and a successful terminal event in an isolated browser fixture. Trace the task-pinned stream in `web/src/pi-web/lib/argus-event-source.ts` and the pending prompt in `web/src/pi-web/hooks/useAgentSession.ts`. Make the composer usable as soon as that turn finishes, before the 15-second poll. Verify a second send immediately, including after refresh, error and cancellation. Protect queued work and newer turns from stale events.

**Then verify and repair the user workflows.** Start with one affected browser case. Check automatic efficient local title selection and persistence, readable Full history with search and explicit export, image-only sends, and natural Pi-hole requests. Continue through every remaining START_HERE section, including long chats, actual compaction, model switching, SSH and the exposed controls.

Keep product failures separate from verifier failures. Never loop the entire live matrix to debug one step. Capture the failing stage, isolate it with a synthetic fixture, fix the cause, then rerun only the affected case. No blind sends, automatic Stop, reload recovery, approval decisions or timeout inflation. If a case remains blocked, record the evidence, continue independent work and return to it before handoff.

Use Compose, focused tests and the full gate for the completed increment. Deploy and verify the actual browser workflows at desktop and phone widths in Chromium and Firefox. Keep one progress note with separate synthetic, API and live evidence. Commit locally in verified slices. Leave the app healthy at http://127.0.0.1:18090 with browser ownership. Preserve owner data and configuration. Do not push. Give one concise handoff with remaining gaps.
