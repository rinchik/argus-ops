# Pi Web UI port — progress

**Current action:** UI.1a in [implementation cards](../../backlog/PI_WEB_UI_PORT_BACKLOG.md). Plan reviewed against actual Argus and pinned donor code; runtime implementation pending.

Baseline `c89cd2d`: native Argus application reported running with the actual shared profile, no browser login, and Discord retired. The existing UI still uses Argus-authored `Layout`, `Chat`, and mock preview panels. The local donor object store was verified at commit `0876cf4eecdc345da3a58f4418d5af96e45b33e7`; no donor code ran during planning. See [feature map](../../plans/PI_WEB_FEATURE_MAP.md) for the exact source and API mapping.

The [implementation guide](../../plans/PI_WEB_IMPLEMENTATION_GUIDE.md) records confirmed integration gaps and supported Pi operations. The [donor import manifest](../../plans/PI_WEB_DONOR_IMPORTS.tsv) maps import paths to pinned Git objects. Record one brief line for each completed slice (ID, commit, result, next slice) below and check off the corresponding backlog item. Continue directly until the actual updated application is running.

| Card                           | Status  | Evidence / commit |
| ------------------------------ | ------- | ----------------- |
| UI.1 Shell and style           | Pending | —                 |
| UI.2 Native workspace          | Pending | —                 |
| UI.3 Chat and live messages    | Pending | —                 |
| UI.4 Explorer, Git, terminal   | Pending | —                 |
| UI.5 Settings and resources    | Pending | —                 |
| UI.6 Operations and deployment | Pending | —                 |
