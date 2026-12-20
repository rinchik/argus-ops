# ADR-0007: Host Ollama via openai-completions compatible endpoint

- Status: accepted
- Date: 2026-12-20

## Context

All inference must stay local. The host runs Ollama natively
(`http://host.docker.internal:11434` from inside the container). The brief
forbids a second Ollama instance, weight downloads in the container, public
exposure of Ollama, and modification of host Ollama configuration.

## Decision

Configure the containerized Pi through its documented compatible-endpoint
path (`models.json`): provider `ollama` with `api: "openai-completions"`,
`baseUrl: http://host.docker.internal:11434/v1`, and a dummy `apiKey`
("ollama"). The intended primary model is `muse-glimmer-1.5:30b-nvfp4`
(present on the host Ollama, supports tools + thinking), but the model is a
configurable default (`ARGUS_PI_MODEL` / `ARGUS_PI_PROVIDER`), not a hardcoded
dependency. `compose.yaml` adds `host.docker.internal:host-gateway` so the
same name resolves on Linux hosts.

## Consequences

- No inference leaves the host; no container-side model management.
- If the host Ollama is unreachable, Pi starts but prompts fail; readiness
  and task outcomes surface this clearly rather than hanging silently.
- Model availability is an operator concern: adding a model to the host
  Ollama requires adding its id to `models.json` (volume) and, if it should
  be the default, `ARGUS_PI_MODEL`.
