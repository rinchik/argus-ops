# Restart after the interrupted browser run

**Next action** — [fix terminal chat settlement](../../backlog/START_HERE.md#resume-here--send-stays-unavailable-after-the-answer). Keep Glimmer's local changes through `887574e`. The [older toolbar review](PHASE_R_TITLE_HISTORY_REVIEW.md) predates these changes.

## Two distinct failures

1. In Playwright 1.52.0 against the deployed UI with intercepted writes, a delayed synthetic task was still running with no answer when the old `waitForReply(page, '4')` returned success. Reproduced on both engines at 1440×900 and 390×844. Whole-page text includes unrelated numbers. The old flow could then generate a title early, stop work, reload or submit another image. The exact last wait of the interrupted process was unavailable.
2. In a separate synthetic stream on Chromium at both widths, one submit was followed by `run.done` at about 5.4 s. Steer remained visible and Send returned around 20.8 s from submit. Inspect `web/src/pi-web/lib/argus-event-source.ts` and `web/src/pi-web/hooks/useAgentSession.ts` for the missing prompt completion signal. The 15 s reconciliation path can mask this bug. The cleanup leaves runtime code unchanged.

## Cleanup and evidence

Commit `b916011` updates `scripts/title-history-browser-verify.mjs` and `test/verification-scripts.test.ts`. One send per fresh session, exact task and role checks, independent image case, scoped positive history search, explicit JSON export and redacted stage output. No automatic Stop, approval decision, reload or retry. No schema or configuration changes.

- Isolated `./scripts/verify.sh` with focused syntax, ESLint, Vitest and Prettier checks passed, including 12 verification-script tests. The full runtime gate remains for the completed application increment.
- Compose Playwright on the served UI completed title, history/search/export and image-only paths with synthetic session, task, upload, stream and title responses in Chromium and Firefox at both widths. The fixture triggered an online event to reconcile after completion. An injected failed task correctly failed the case without replay. These checks establish the verifier flow only.
- No owner task, title, session or setting was changed by the cleanup. Real Pi inference, durable native rename, image handling and prompt settlement without forced reconciliation remain for Glimmer. Keep previous valid evidence and record only new observations here.
