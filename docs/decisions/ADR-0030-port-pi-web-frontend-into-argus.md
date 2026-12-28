# ADR-0030 — Direct Pi Web frontend port

**Status:** Accepted direction, implementation pending. Owner request 2026-12-28.

Pi Web v0.9.3 (MIT, `0876cf4eecdc345da3a58f4418d5af96e45b33e7`) was previously inspected but no upstream UI components were imported. The resulting independently authored dashboard does not meet the owner's requested Pi Web experience.

Use the existing pinned upstream React component tree, styles, hooks, browser helpers and reviewed assets as the primary Argus frontend. Adapt them to the existing Vite/React Router application and a single typed Argus API client. Make the Pi workspace the home screen; integrate the existing statistics and operations pages within it.

This supersedes ADR-0027's former two-helper/adopt-or-rewrite preference for the frontend only. Review relevant browser code at the point it is ported and record exact provenance and license. Preserve the existing Argus execution backend, typed worker boundary, local inference, single shared profile and data integrity. Do not import the upstream server, API implementations, native installer, server-side terminal/process management, credential providers, external push service or upstream lifecycle scripts. User-directed local no-login access remains in force; no new readiness or authentication workflow. The owner manages remote access.

See [UI port plan](../../application_roadmap/2026/12/03-pi_web_ui_port/plans/PI_WEB_UI_PORT_MASTER_PLAN.md).
