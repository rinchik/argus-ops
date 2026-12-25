# Pi skills, extensions, prompt templates, and packages

> **Version scope:** The exclusions below describe the implemented 1.x container.
> [ADR-0025](decisions/ADR-0025-compose-shared-pi-profile-and-cli-handoff.md) supersedes them for the
> planned 2.0 container worker, which must use the real shared host Pi resources, session history and
> memory through scoped bind mounts and safe CLI handoff. The web/control plane never mounts it.

Argus Ops supports the Pi resource ecosystem **inside the container only**,
against the pinned Pi 1.10.0. The host Pi installation is never mounted,
read, or modified. Inventory is exposed read-only at `GET /v1/resources`
and in the dashboard's Resources page.

## Where Pi looks (containerized instance)

Pi discovers resources from the isolated agent directory
(`/var/lib/argus/pi-config`, a named volume):

| Resource         | Agent-dir location                                 | Notes                                                        |
| ---------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| Skills           | `skills/<name>/SKILL.md`                           | Recursive discovery; frontmatter `name` + `description`      |
| Extensions       | `extensions/*.ts` / `*.js`, `extensions/*/index.*` | Code — executes when Pi loads it                             |
| Prompt templates | `prompts/*.md`                                     | Become `/name` slash commands                                |
| Packages         | `settings.json` → `packages`                       | npm / git / local sources, see below                         |
| Settings         | `settings.json`                                    | `extensions` / `skills` / `prompts` resource lists, defaults |

`--no-approve` is passed at spawn time, so project-local `.pi/` resources in
the workspace are ignored. Only agent-dir resources, explicit CLI paths, and
configured extra directories load.

## Configuration

All values are `ARGUS_PI_*` environment variables, validated at startup. (Paths, the API bind, and timeouts are fixed constants — see `docs/configuration.md`.)
Extra directories are passed to Pi as structured argv at spawn time
(`--skill`, `--extension`, `--prompt-template`) and are inventoried:

```sh
ARGUS_PI_SKILL_DIRS=/var/lib/argus/pi-resources/skills
ARGUS_PI_EXTENSION_DIRS=/var/lib/argus/pi-resources/extensions
ARGUS_PI_PROMPT_DIRS=/var/lib/argus/pi-resources/prompts
ARGUS_PI_PACKAGE_DIRS=/var/lib/argus/pi-resources/packages/my-pkg
ARGUS_PI_EXTENSIONS=/var/lib/argus/pi-resources/extensions/one.ts
ARGUS_PI_SKILLS=/var/lib/argus/pi-resources/skills/solo
ARGUS_PI_PROMPT_TEMPLATES=/var/lib/argus/pi-resources/prompts/review.md
ARGUS_PI_NO_EXTENSIONS=false   # set true to disable a category entirely
```

## Mounting host resources read-only

Copy or bind-mount **individual resource directories** — never the whole
host `~/.pi` directory, and never `auth.json`, `sessions/`, `memory/`, or
`models-store.json`:

```yaml
services:
  argus:
    volumes:
      - ./pi-resources/skills:/var/lib/argus/pi-resources/skills:ro
      - ./pi-resources/extensions:/var/lib/argus/pi-resources/extensions:ro
      - ./pi-resources/packages/my-pkg:/var/lib/argus/pi-resources/packages/my-pkg:ro
    environment:
      ARGUS_PI_SKILL_DIRS: /var/lib/argus/pi-resources/skills
      ARGUS_PI_EXTENSION_DIRS: /var/lib/argus/pi-resources/extensions
      ARGUS_PI_PACKAGE_DIRS: /var/lib/argus/pi-resources/packages/my-pkg
```

Read-only mounts (`:ro`) are strongly recommended: Argus Ops never writes
to resource directories, and a read-only mount proves it.

### What is never imported

- Credentials / authentication files (`auth.json`, API keys, OAuth state)
- Personal conversation history (`sessions/`)
- Memory databases (`memory/`, `models-store.json`)
- The host `settings.json` wholesale — packages are declared in the
  container's own `settings.json` inside the `argus-pi-config` volume.

The inventory scanner only reads `SKILL.md`, prompt `*.md` files, extension
entry files, `package.json`, and `settings.json`. It never opens auth,
session, or memory files.

## Installing packages inside Docker

Pi packages install into the container's agent directory (`pi install`
writes `settings.json` and caches under `npm/` / `git/` inside the agent
dir volume). To install a package for Argus Ops:

```sh
docker compose exec argus pi install npm:@example/pi-tools@1.0.0
docker compose restart argus   # Pi is a long-lived process; restart to load
```

Dependencies declared in a package's `dependencies` are installed by Pi
into its managed `npm/` directory inside the container. Host-provided
packages (`@earendil-works/pi-ai`, `pi-coding-agent`, `pi-tui`, `typebox`)
must be `peerDependencies`, per Pi's package rules.

**Compatibility validation** (checked by the inventory, surfaced as
diagnostics): skill names are kebab-case (≤64 chars), descriptions are
present (≤1024 chars), extension files are `.ts`/`.js`, prompt templates
parse frontmatter, `package.json` is valid JSON and `pi.*` manifest paths
exist. Linux ARM64 compatibility is the operator's responsibility at
install time: native dependencies in packages must have arm64 Linux
builds. Pi warns and skips packages that fail to install; Argus Ops
surfaces that as unavailable live diagnostics, never a startup crash.

## Tool restrictions are preserved

`ARGUS_PI_TOOLS` (default `read,grep,find,ls,bash`) is still passed as
`--tools` at spawn time, before any resource flags. Extension-registered
tools outside the allowlist are not enabled. Extensions themselves are
code: they run inside the container with the container's permissions, so
review third-party extension source before enabling it — the same rule as
upstream Pi. The dashboard shows the effective allowlist and marks
extension-registered tools as "not necessarily enabled".

## Adding, updating, and removing resources

- **Add**: drop a skill directory / extension file / prompt template into
  a configured directory (or the agent-dir `skills/`, `extensions/`,
  `prompts/`), or `pi install` a package. Restart the container — the Pi
  process is long-lived and does not hot-reload resources.
- **Update**: replace the files in the (read-only) mount or re-run
  `pi update --extensions` inside the container, then restart. The
  Resources page re-scans on every request.
- **Remove**: delete the directory/file or `pi remove <source>` inside the
  container, then restart. Nothing is deleted automatically.
- **Verify**: `GET /v1/resources` or the Resources page shows counts,
  validity issues, missing configured directories, and live
  `get_commands` / `get_available_models` results when Pi is running.

## Example

`docker/pi-config/skills/disk-check/SKILL.md` (seeded into fresh
volumes) is a read-only disk-usage runbook shipped as documentation of the
format. It uses only the default read-only tools.
