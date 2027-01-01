# Toolbar and image follow-up · review of 88866ed

[Execution checklist](../../backlog/START_HERE.md) · [automatic model selection](../../plans/CHAT_RELIABILITY_RECOVERY_MASTER_PLAN.md#automatic-local-title-selection) · [Glimmer handoff](PHASE_R_RECHECK_FIXES.md).

The served build was `index-DBCfXPeJ.js`, Pi 1.12.0, four services healthy on loopback port 18090. The full Compose check initially stopped on Markdown formatting in the last handoff. After correcting the list continuation, `./scripts/verify.sh` exited 0 with 347 control, 94 web, 171 worker, 20 relay and 16 egress tests (648 total), plus format, lint, type and build checks.

## Reproductions

Using Playwright 1.52.0 in Compose against the served UI with synthetic session history and intercepted writes, both Chromium and Firefox at 1440×900 and 390×844 produced the same toolbar failures. No owner chat was submitted, renamed or exported.

- **Generate title.** Load a saved synthetic conversation by deep link. The enabled button produced zero generate-title requests, no title change and no page exception. `web/src/pi-web/components/AppShell.tsx` initializes `selectedSession` to null and captures it in `handleAutoName`. Its callback dependencies omit the selected session. After asynchronous restore the old callback still returns early. Test the rendered button after restore and session changes, including the toolbar overflow on phones.
- **Second title obstacle.** The deployed title preference was unset. After fixing the click, the current `src/api/routes/native-sessions.ts` would respond 428 to an ordinary request with no model. The client then asks for a model and preselects the first catalog row. Replace that default with automatic local selection. The worker currently reads the first 12 entries across all branches, including tool text, and uses a 30-second HTTP timeout. The native engine waits 60 seconds. Exercise cold, missing, slow and invalid model responses without touching the active chat.
- **Full history.** Each click triggered exactly one JSON download. `handleViewFullHistory` calls `fetchFullSessionHistory`, creates a blob and clicks a download link. It has no reading view. The export helper requests every page and does not pin the selected leaf by default. The worker now projects the selected ancestry separately from the navigation tree. Reuse that distinction and the existing message renderer. Inspect history without navigating Pi to another leaf.
- **Image-only.** Both desktop browsers produced one upload and a task request with one attachment and an empty prompt. In a separate isolated Fastify test using the attachment harness and stubbed native dispatcher, upload returned 201. Native image-only submission failed before dispatch with 400 `prompt is required for native dispatch`. Captioned submission returned 201. The existing attachment-only test omits `nativeSessionRef` and exercises the legacy path.

## Local model observations

Read-only inventory found ten text models in the profile and ten installed Ollama models. Eight IDs matched verbatim. Two used an implicit default tag in the profile. Four exact matches had blank parameter-size strings. No model was resident during the check. The smallest installed candidate, `hf.co/LiquidAI/LFM2.5-2.6B-GGUF:Q4_K_M`, was about 1.67 GB and the only profile entry marked non-reasoning. It is a plausible cold choice. No inference benchmark was run. Metadata access through the deployed gateway still needs verification. Never treat raw host visibility as authorization to send a title to an uncatalogued model.

## Regression evidence and remaining work

- A delayed synthetic rejection after Stop restored the draft, and the following distinct send remained pinned without an unwanted cancellation in both browsers at both widths. Mobile Stop was inside the composer's More controls menu. The toolbar has another button with the same accessible name.
- With the real local catalog and mocked command responses, both desktop browsers sent the expected A→B→A→B model changes and one captioned image submission for B. Firefox used the Send button in a fresh run after Enter failed to submit in an earlier run. Actual model execution, image understanding and persistence still need deployed evidence.
- The live verifier measures time until an assistant element's text contains a requested marker. This cannot establish first paint. Prior reported second/third marker times were 2.8/3.6 s in desktop Chromium, 16.7/16.4 s in desktop Firefox and 23.7/22.4 s on mobile Chromium. Check distinct first paint, first useful answer and terminal task status before attributing the spread to a browser or provider. Tool checks use text matches, the Pi-hole case names the skill and the memory prompt contains its expected marker. Require call/result evidence in the next run.
- Retain all remaining cases in the [single assignment](../../backlog/START_HERE.md). This review changed documentation only.
