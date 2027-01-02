# Muse Glimmer · Recover sessions and clean up the Argus workspace

Implement this focused D3/D6 pass from current HEAD. Read AGENTS.md, the relevant sections of backlog/START_HERE.md in this track and the correction review for b4fa612. Preserve those fixes. Work through diagnosis, implementation, verification and deployment. Leave D4 and unrelated backlog work for the next pass.

## 1. Make existing conversations reliable

The owner sees “This session is no longer available — its saved file could not be found” when opening some sessions. Find out why. In web/src/pi-web/hooks/useAgentSession.ts the history handler catches every 404 and checks active work. Compare the actual response codes from src/api/routes/native-sessions.ts and what reaches the hook. An idle task alone cannot establish file loss.

- Inspect affected existing sessions read-only under current browser ownership. Trace list, search and restored selection through the opaque ref, catalog mapping, native ID, worker discovery, file and selected branch. Compare a working session. Report only aggregate counts by cause. If the live case cannot be reproduced, say so and reproduce the distinct paths with synthetic fixtures.
- Repair the source of incorrect mappings or stale discovery where proven. Check delayed first save, stopped or failed first turn, refresh after create/fork, rename, archive, older pages and CLI-created sessions. Never match by title or silently open another conversation. A valid session must reopen with its original history and branch after reload.
- Distinguish unknown ref, archived, confirmed missing, pending write and temporary failure. Prevent stale replies or retry timers from replacing the current selection, including A → B → A. Keep active work attached. Bound retries and offer Retry on transient failure. Never infer deletion from a timeout, filtered list, incomplete scan or one 404.
- Clean Recents, search and startup restore consistently. Keep confirmed unavailable records out of ordinary active results and make them accessible for recheck. Restore recovered entries without duplicates. Avoid booting into a dead selection. For a broken deep link, show one concise inline explanation with appropriate recovery actions. Preserve per-session drafts, attachments and scroll. Never silently send, move a draft, delete files or rows, bulk archive, rewrite owner history or clear all browser storage.

## 2. Make sessions the center of the workspace

Use Codex desktop as the visual and interaction reference. Adapt the existing Pi Web components under ADR-0030. Aim for a quiet left sidebar, readable conversation and stable composer.

- In SessionSidebar.tsx and lib/file-explorer-state.ts, open with Explorer collapsed from first paint, including upgrades with the old open preference and unavailable storage. Start each fresh app load collapsed. Keep explicit toggles across session switches during that visit.
- Keep New chat and search easy to reach at the top. Let Sessions fill **all remaining sidebar height** down to a compact Explorer toggle and footer. When collapsed, remove the splitter, reserved height, stale saved size and blank panel. Only the list scrolls. Expand on demand, allow resizing and reclaim the space immediately on collapse. Check short windows and no project selected.
- Use compact project groups and recent rows, clear selected and running states, consistent icons, spacing and typography. Keep long titles readable. Reveal secondary actions on hover or keyboard focus with a touch-accessible menu. Avoid duplicate controls and visual clutter.
- Walk the whole shell, chat, history, composer, drawers, settings and operations views. Fix inconsistent spacing, clipping, focus, contrast, competing scroll areas and confusing empty, loading or error states. Preserve existing actions, shortcuts, Stop, approvals and terminal access. Verify phone navigation, keyboard opening and dismissal, and return to the same conversation.

## 3. Prove the fixes

Add regression tests for the distinct history outcomes, restoration, draft isolation and stale responses. In Chromium and Firefox at desktop and phone widths, check fresh and legacy preferences, zero and many sessions, long names, resizing, toggling, switching projects, Back and reload. Assert panel bounds and no leftover splitter. Capture before/after screenshots using synthetic data only. Verify a real previously affected session read-only where available. Separate proven recovery from unresolved missing data.

Use isolated Compose fixtures for writes, faults and concurrency. Keep inference local and browser ownership intact. Leave networking, Caddy, DNS, authentication and the shared profile configuration unchanged. Run focused checks before each local commit and ./scripts/verify.sh for the completed runtime increment. Deploy with all three Compose files as specified in AGENTS.md using the command below.

```sh
docker compose --env-file docker/native.env -f compose.yaml -f compose.native.yaml -f compose.caddy.yaml --profile bridge up -d --build
```

Check deployed behavior. Update the phase note with causes, counts, changed files, commits, verification, redacted visual evidence and remaining gaps. Never include private titles, paths, session IDs, transcripts or secrets. Do not push. Return a short owner-facing summary of what was recovered, what remains unavailable and how the sidebar now behaves.
