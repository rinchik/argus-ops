# Argus Ops workspace

This is the agent's working directory inside the Argus Ops container. It
persists across container rebuilds via the `argus-data` Docker volume.

The agent's tools are `read,grep,find,ls,bash` by default. `bash` is
for non-destructive diagnostics inside the container only; `edit`/`write`
are not enabled. Generated artifacts, scratch files, and any downloads
performed during tasks land here — keep it that way; nothing outside
this directory is writable by the agent.

Host project documentation is mounted **read-only** at
`/host-workspace` (host: `/Volumes/Projects/workspace`). Consult the
relevant project's `README.md`/`docs/` there when a task relates to it;
never read secrets (`.env`, keys, credentials) from the mount. See the
appended system prompt (`agent-instructions.md` in the Pi config
directory) for the full policy.

`AGENTS.md` (this file) is loaded by Pi as workspace context. The stricter
operational policy lives in the appended system prompt
(`agent-instructions.md` in the Pi config directory).
