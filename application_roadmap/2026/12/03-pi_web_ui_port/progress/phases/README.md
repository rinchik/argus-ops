# Pi Web UI port — progress

**Current action:** [Profile parity and functional completion](../../backlog/PROFILE_PARITY_AND_FUNCTIONAL_COMPLETION.md), P.1a. Independent verification at 1aaa931 confirmed incomplete profile-backed model/resource settings and broken project explorer; runtime UI renders, but prior completion is superseded by the remaining behavior tasks. See the [independent full feature audit](FUNCTIONAL_AUDIT.md) for browser checks, synthetic verification, and the source defects covering all original 23 slices.

Baseline `c89cd2d`: native Argus application reported running with the actual shared profile, no browser login, and Discord retired. The existing UI still uses Argus-authored `Layout`, `Chat`, and mock preview panels. The local donor object store was verified at commit `0876cf4eecdc345da3a58f4418d5af96e45b33e7`; no donor code ran during planning. See [feature map](../../plans/PI_WEB_FEATURE_MAP.md) for the exact source and API mapping.

The [implementation guide](../../plans/PI_WEB_IMPLEMENTATION_GUIDE.md) records confirmed integration gaps and supported Pi operations. The [donor import manifest](../../plans/PI_WEB_DONOR_IMPORTS.tsv) maps import paths to pinned Git objects. Record one brief line for each completed slice (ID, commit, result, next slice) below and check off the corresponding backlog item. Continue directly until the actual updated application is running.

| Card                           | Status | Evidence / commit                                        |
| ------------------------------ | ------ | -------------------------------------------------------- |
| UI.1 Shell and style           | Done   | `a08eaa4`, `5ff7662`, `dfad4b2`                          |
| UI.2 Native workspace          | Done   | `81d6346`, `29a3443`                                     |
| UI.3 Chat and live messages    | Done   | `a08eaa4`, `d0ba39c`                                     |
| UI.4 Explorer, Git, terminal   | Done   | `4bffe04`, `d0ba39c`, `0d5d710`                          |
| UI.5 Settings and resources    | Done   | `d0ba39c`                                                |
| UI.6 Operations and deployment | Done   | native-smoke PASS, verify exit 0, live at 127.0.0.1:8090 |
