# Argus Ops workspace

This is the agent's working directory inside the Argus Ops container. It
persists across container rebuilds via the `argus-data` Docker volume.

The agent's default tools are restricted to read-only inspection
(`read,grep,find,ls`). Generated artifacts, scratch files, and any
downloads performed during tasks land here — keep it that way; nothing
outside this directory is writable by the agent.

`AGENTS.md` (this file) is loaded by Pi as workspace context. The stricter
operational policy lives in the appended system prompt
(`agent-instructions.md` in the Pi config directory).
