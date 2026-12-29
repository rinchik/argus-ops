# Profile parity completion — second pass

After chat core repair (see PHASE_CHAT_CORE_REPAIR.md), the
remaining profile-parity backlog was worked through in small
commits. Full `./scripts/verify.sh` passes (317 controller +
51 web + 134 worker + 17 relay + 14 egress tests), the live
app was redeployed, and the rendered browser verification
passes 7/7 on the final build.

## Landed

- History projection now covers all Pi 1.12 entry types
  (branch_summary, custom_message, label, session_info,
  usage); fixed the `level` vs `thinkingLevel` mismatch
  that reset restored thinking level to 'off'.
- Byte-exact file download/upload (P.3d): worker
  readBytes/writeBytes/createIn, runner protocol ops,
  relay/engine/routes, web download/upload with conflict
  strategies. Text paths unchanged.
- Atomic settings.json writes + `set_enabled_models`
  command (P.2c foundation); enabledModels panel now
  reads real Pi patterns and writes through the worker
  instead of a localStorage duplicate.
- Memory recall returns the full record; the editor
  fetches it fresh and appends a new entry instead of
  re-posting an excerpt (P.4d).
- Scoped session archive (P.4e): rename to a non-.jsonl
  name in the worker; confirm dialog is the approval;
  Argus history rows preserved. Full HTML export stays
  unexposed (Pi RPC takes a host path); paginated JSON
  download is the complete-history equivalent.
- Bounded server-side history search (P.4e) replacing the
  client scan of 20 sessions / one page each.
- Terminals run bash in the worker image so End/Home and
  arrows bind (dash printed raw escapes) (P.3c).
- AgentsConfig replaced with a read-only panel over real
  inventory, slash commands, tools, and profile defaults
  (P.2b); no fabricated sub-agent feature.
- native-smoke runs concurrently with the live app via
  `ARGUS_API_HOST_PORT` (default 8090).

## Deliberately left open

- P.2b: system-prompt exposure from Pi (no RPC surface in
  1.12); skill/plugin install/update remain honest
  CLI-managed errors, not fake success.
- P.5a: final placeholder sweep is partial; remaining
  CLI-managed error surfaces are truthful refusals.
- P.5b: the synthetic browser chat suite in browser-verify
  is wired but has not yet been run against the synthetic
  Compose stack (it needs the fake model + playwright
  package staged); live-browser verification covers the
  same flows against the real profile.

Nothing pushed. App running at http://127.0.0.1:8090.
