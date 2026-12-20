# Skills and runbooks

This directory is the Pi agent's skills directory inside the Argus Ops
container. Add skill directories here (each with a `SKILL.md`) to give the
agent specialized procedures, e.g. incident runbooks or monitoring checklists.

- The directory persists across container rebuilds via the `argus-pi-config`
  Docker volume.
- Do not place credentials in skills. Skills are instructions, not secrets.
- See docs/pi-integration.md for how Pi discovers skills.
