# Phase 6 — Extension / Pi Web parity accounting (06.6)

Every feature family discovered in the 00.4 upstream review
is accounted for below. Status is honest: implemented,
rewritten against Argus contracts, or an explicit gap.

| Feature family                            | Status                    | Evidence                                  |
| ----------------------------------------- | ------------------------- | ----------------------------------------- |
| Chat composer, streaming, follow-up/steer | Implemented               | 01.3, 05.2, 05.3                          |
| Session list, fork, rename, branch tree   | Implemented               | 05.1, BranchTree (06.6)                   |
| Slash commands                            | Implemented (allowlisted) | 04.6a, 05.4, SlashAutocomplete (06.6)     |
| Skills / extensions / models / tools      | Implemented (fixture)     | 05.4, 05.5                                |
| Memory                                    | Synthetic fixture only    | 05.6 — real engine unproven, 09.3         |
| Files / media / git / terminal            | Implemented (scoped)      | 06.1–06.4                                 |
| Extension dialogs                         | Implemented               | 05.7                                      |
| Extension custom widgets/panels           | Safe inert rendering only | ExtensionWidget (06.6)                    |
| Extension web-cards / arbitrary HTML      | **Gap — denied**          | No raw HTML/SVG execution (06.2, 06.6)    |
| Side chat / subagent visibility           | **Gap**                   | Not exposed by checked Pi surfaces        |
| Context/tool stats, private export        | **Gap**                   | Deferred; Argus analytics remain separate |
| Custom TUI surfaces                       | **Gap**                   | Pipe-based terminal only (06.3)           |

Malicious widget/card payloads are denied by the
whitelisted renderer (HTML-bearing fields dropped).
Compatibility gaps above stay open until a reviewed
implementation lands; nothing here is claimed complete
on the basis of the donor source alone.
