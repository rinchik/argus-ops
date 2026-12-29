# Start here — finish the actual Pi Web interface

**Immediate priority (2026-12-29):** [Chat reliability recovery — track 04](../../04-chat_reliability_recovery/backlog/START_HERE.md). After baseline `88f5f12`, the owner reported additional real chat failures. The live API and code analysis confirmed concrete stale-session, model identity, first-turn selection and Git issues. Complete the new track before continuing remaining parity work. The earlier [chat core repair](CHAT_CORE_REPAIR.md) and its evidence remain relevant history and are superseded for outstanding core reliability work by track 04.

**Remaining implementation:** [Profile parity and functional completion](PROFILE_PARITY_AND_FUNCTIONAL_COMPLETION.md), starting at P.1a. The initial UI port is deployed, but independent verification found missing native profile and interaction parity. Execute every unchecked slice in the new continuation backlog before marking the port complete.

Read [AGENTS.md](../../../../../AGENTS.md), then the first unchecked slice in the [continuation backlog](PROFILE_PARITY_AND_FUNCTIONAL_COMPLETION.md). The [original implementation cards](PI_WEB_UI_PORT_BACKLOG.md) remain the feature inventory.
The [implementation guide](../plans/PI_WEB_IMPLEMENTATION_GUIDE.md) provides exact extraction commands, actual Argus API gaps and Pi 1.12 command mappings.
Use the [donor import manifest](../plans/PI_WEB_DONOR_IMPORTS.tsv) to find browser dependencies and the [feature/API map](../plans/PI_WEB_FEATURE_MAP.md) for component behavior. Read only sections for the current slice.

Upstream source is already available at /private/tmp/piweb-quarantine/src, commit
0876cf4eecdc345da3a58f4418d5af96e45b33e7. Use the original React components, layout and CSS. The [master plan](../plans/PI_WEB_UI_PORT_MASTER_PLAN.md) describes the outcome and existing constraints.

After the chat reliability recovery track is complete, continue remaining unchecked profile-parity tasks; the initial UI.1–UI.6 implementation is already present. Implement, run focused affected checks, commit and check off the slice. Continue to the next one without a handoff. If context becomes limited, resume from the first unchecked slice and its compact [progress note](../progress/phases/README.md). Do not re-read the whole upstream repository or repeat completed work. Preserve actual chat, profile, local model, history and statistics during implementation. All work is containerized.

No browser login, readiness status, mandatory diagnostic preflight, VPN work or separate reviewer checkpoint. Fix integration gaps as they occur. Run full verification once on the finished runtime.

Completion means the actual application URL presents the working upstream-derived UI and all applicable upstream features. Deploy through the existing Compose project, leave it running, return one consolidated handoff. Do not push.
