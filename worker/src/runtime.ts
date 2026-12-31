import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { WorkerConfig } from './config.js';
import { createExecutionServer, type ExecutionServerConfig } from './execution-server.js';
import { PiRpcProcess } from './pi-rpc.js';
import { RunnerSupervisor } from './supervisor.js';
import { ToolGate, type GrantCheck } from './pi-extension/gate.js';
import { GrantStore } from './grant-store.js';
import { loadProviderPolicy, mapHostLoopbackEndpoint } from './policy.js';
import { validateWorkerAccess, type JournalSnapshot } from './profile-ownership.js';
import { fenceLeaseCheck } from './ownership.js';
import { validateSessionCwd } from './cwd-policy.js';
import { assertMountManifest, loadMountManifest } from './mount-policy.js';
import { createSshProbeHandler } from './ssh/execution.js';
import { FileService } from './file-service.js';
import { GitService } from './git-service.js';
import { TerminalManager } from './terminal.js';
import { MediaStaging } from './media-staging.js';
import { randomUUID } from 'node:crypto';

/**
 * Materialize a writable Pi agent dir from a (possibly
 * read-only) profile: copy settings.json/models.json and
 * the reviewed resource trees (skills, extensions, prompt
 * templates) so Pi loads the authoritative resources, not
 * an empty runtime dir (09.0c1). Session and memory stores
 * stay on the shared profile mounts; only config and
 * resource files are copied. Refresh is destructive of
 * stale state only: runtime resource trees and config
 * files absent from the profile are removed, so a resource
 * deleted upstream never lingers in the runtime dir
 * (09.1a1). Safe to re-run before each ownership acquire.
 */
export interface RuntimeAgentDirOptions {
  /** When set, loopback provider baseUrls in the runtime copy
   *  are rewritten to the gateway host only if the rewritten
   *  URL is in this allowlist (09.1a4). The shared profile
   *  file is never modified. */
  readonly allowedEndpoints?: readonly string[];
  readonly gatewayHost?: string;
}

export function prepareRuntimeAgentDir(
  profileDir: string,
  runtimeDir: string,
  options: RuntimeAgentDirOptions = {},
): string {
  if (profileDir === runtimeDir) return profileDir;
  mkdirSync(runtimeDir, { recursive: true });
  for (const name of ['settings.json', 'models.json']) {
    const source = join(profileDir, name);
    const target = join(runtimeDir, name);
    if (!existsSync(source)) {
      rmSync(target, { force: true });
      continue;
    }
    if (name === 'models.json') {
      if (adaptModelsJson(source, target, options)) continue;
    }
    cpSync(source, target, { force: true });
  }
  for (const sub of ['skills', 'extensions', 'prompts', 'npm']) {
    const source = join(profileDir, sub);
    const target = join(runtimeDir, sub);
    rmSync(target, { recursive: true, force: true });
    if (existsSync(source)) cpSync(source, target, { recursive: true, force: true });
  }
  // Git package checkouts (skills from git: packages): refresh
  // like every other resource tree so Pi sees upstream updates
  // and removals instead of a stale copy-once snapshot. The
  // host CLI remains authoritative for package updates; this
  // only re-materializes the read-only checkout locally.
  const gitSource = join(profileDir, 'git');
  const gitTarget = join(runtimeDir, 'git');
  rmSync(gitTarget, { recursive: true, force: true });
  if (existsSync(gitSource)) cpSync(gitSource, gitTarget, { recursive: true, force: true });
  applyLocalCompactionBudget(runtimeDir);
  return runtimeDir;
}

/** Local-performance working budget for Argus execution only
 *  (R.26). Pi compacts when projected context exceeds
 *  `contextWindow - reserveTokens`, so a per-model
 *  `reserveTokens` derived from the catalog window sets a
 *  working threshold far below the advertised maximum:
 *  uncached prefill on the owner's 30B local model measures
 *  ~130 tokens/s, so a 32k threshold keeps a turn usable
 *  while the catalog window (up to 262144) does not.
 *  Applied only to the worker-local runtime copy of
 *  settings.json — the shared profile file and its
 *  `compaction.enabled` flag are never touched, and
 *  `keepRecentTokens` keeps the post-compaction context
 *  well below the threshold so compaction does not churn.
 *  Returns true when the runtime settings file changed. */
export const LOCAL_COMPACTION_BUDGET_TOKENS = 32_768;
export const LOCAL_COMPACTION_KEEP_RECENT_TOKENS = 8_000;

export function applyLocalCompactionBudget(runtimeDir: string): boolean {
  const settingsFile = join(runtimeDir, 'settings.json');
  const modelsFile = join(runtimeDir, 'models.json');
  if (!existsSync(settingsFile) || !existsSync(modelsFile)) return false;
  let settings: Record<string, unknown>;
  let modelsDoc: unknown;
  try {
    settings = JSON.parse(readFileSync(settingsFile, 'utf8')) as Record<string, unknown>;
    modelsDoc = JSON.parse(readFileSync(modelsFile, 'utf8')) as unknown;
  } catch {
    return false;
  }
  const providers = (modelsDoc as { providers?: unknown }).providers;
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return false;
  const overrides: Record<string, Record<string, number>> = {};
  for (const [provider, entry] of Object.entries(providers as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const models = (entry as { models?: unknown }).models;
    if (!Array.isArray(models)) continue;
    for (const model of models) {
      if (!model || typeof model !== 'object' || Array.isArray(model)) continue;
      const id = (model as { id?: unknown }).id;
      const contextWindow = (model as { contextWindow?: unknown }).contextWindow;
      if (
        typeof id !== 'string' ||
        typeof contextWindow !== 'number' ||
        contextWindow <= LOCAL_COMPACTION_BUDGET_TOKENS + LOCAL_COMPACTION_KEEP_RECENT_TOKENS
      ) {
        continue;
      }
      overrides[`${provider}/${id}`] = {
        reserveTokens: contextWindow - LOCAL_COMPACTION_BUDGET_TOKENS,
        keepRecentTokens: LOCAL_COMPACTION_KEEP_RECENT_TOKENS,
      };
    }
  }
  if (Object.keys(overrides).length === 0) return false;
  const existingCompaction = (settings['compaction'] as Record<string, unknown> | undefined) ?? {};
  const existingOverrides = (existingCompaction['modelOverrides'] as
    | Record<string, unknown>
    | undefined) ?? {};
  // Explicit per-model overrides in the owner's settings win
  // over generated budget overrides; generated entries only
  // fill models the owner has not configured. Other explicit
  // compaction fields (reserveTokens, keepRecentTokens,
  // enabled) are carried through untouched.
  const mergedOverrides: Record<string, unknown> = { ...overrides };
  for (const [key, value] of Object.entries(existingOverrides)) mergedOverrides[key] = value;
  if (Object.keys(mergedOverrides).length === Object.keys(existingOverrides).length) return false;
  const compaction = {
    ...existingCompaction,
    modelOverrides: mergedOverrides,
  };
  writeFileSync(settingsFile, JSON.stringify({ ...settings, compaction }, null, 2) + '\n', {
    mode: 0o600,
  });
  return true;
}

/** Rewrite host-loopback provider baseUrls in the runtime
 *  copy of models.json to the gateway host, only when the
 *  rewritten URL is allowlisted, and mask provider apiKeys
 *  for every provider whose endpoint is not an allowed
 *  local endpoint (09.1a4). The shared profile file is
 *  never modified. Returns true when a sanitized file was
 *  written. Unparseable files are left to the caller to
 *  copy verbatim; Pi's endpoint check then fails closed. */
function adaptModelsJson(source: string, target: string, options: RuntimeAgentDirOptions): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(source, 'utf8')) as unknown;
  } catch {
    return false;
  }
  const providers = (parsed as { providers?: unknown }).providers;
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return false;
  const allowed = new Set(
    (options.allowedEndpoints ?? []).map((endpoint) => endpoint.replace(/\/+$/, '')),
  );
  let changed = false;
  for (const provider of Object.values(providers as Record<string, unknown>)) {
    if (!provider || typeof provider !== 'object' || Array.isArray(provider)) continue;
    const entry = provider as { baseUrl?: unknown; apiKey?: unknown };
    if (typeof entry.baseUrl === 'string') {
      const mapped = mapHostLoopbackEndpoint(
        entry.baseUrl,
        options.gatewayHost ?? 'host.docker.internal',
      );
      if (mapped !== entry.baseUrl && allowed.has(mapped.replace(/\/+$/, ''))) {
        entry.baseUrl = mapped;
        changed = true;
      }
    }
    // Keep an apiKey only for a provider whose (possibly
    // mapped) endpoint is explicitly allowed; mask the rest
    // so the worker-local copy never carries cloud keys.
    const endpoint = typeof entry.baseUrl === 'string' ? entry.baseUrl.replace(/\/+$/, '') : '';
    if ('apiKey' in entry && !allowed.has(endpoint)) {
      delete entry.apiKey;
      changed = true;
    }
  }
  if (!changed) return false;
  writeFileSync(target, JSON.stringify(parsed, null, 2) + '\n');
  return true;
}

export interface WorkerRuntimeOptions {
  /** Test shim: arguments placed before the Pi flags. */
  readonly piArgsPrefix?: readonly string[];
  /** Verified ownership lease, re-checked at effect time with the request epoch. */
  readonly leaseCheck?: (expectedEpoch?: number) => boolean;
  /** One-use tool grants; defaults to denying every non-safe-read tool. */
  readonly grantCheck?: GrantCheck;
  readonly journalSnapshot?: JournalSnapshot;
  readonly fenceNonceHash?: string | null;
  readonly homeDir?: string;
  /** Coordination directory read fresh on every lease check (04.9b2). */
  readonly fenceDir?: string;
}

/**
 * Worker composition (task 04.9b). Builds the real Pi RPC
 * process, supervisor, tool gate, provider policy, and typed
 * execution server. Enabled startup is fail-closed: TLS
 * material, a fingerprint allowlist, and a loaded provider
 * policy are all required before anything listens.
 */
export function createWorkerRuntime(
  config: WorkerConfig,
  options: WorkerRuntimeOptions,
): {
  server: Server;
  supervisor: RunnerSupervisor;
  pi: PiRpcProcess;
  verifyOwnership: () => void;
  refreshAgentDir: () => string;
  stop: () => Promise<void>;
} {
  if (!config.executionCertFile || !config.executionKeyFile) {
    throw new Error('worker runtime requires execution TLS material (cert and key)');
  }
  if (config.allowedClientFingerprints.length === 0) {
    throw new Error('worker runtime requires a non-empty client fingerprint allowlist');
  }
  // Mandatory manifest validation when a profile manifest is
  // configured: an invalid manifest must never start Pi.
  if (config.profileManifest) {
    assertMountManifest(loadMountManifest(config.profileManifest));
  }
  const policy = loadProviderPolicy(process.env);
  if (policy.allowedEndpoints.length === 0) {
    throw new Error('worker runtime requires a non-empty provider endpoint allowlist');
  }
  // Models are no longer duplicated in an env list: the profile
  // models.json catalog, filtered by these endpoints, is
  // authoritative (P.1b). WORKER_PROVIDER_MODELS, when set, is
  // only a legacy fallback for profiles without models.json.
  const homeDir = options.homeDir ?? '/var/lib/argus/home';
  mkdirSync(config.piSessionDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  // Pi spawns in a validated project cwd, never the sessions
  // directory (09.1a4.2); an unvalidated WORKER_PI_CWD fails
  // startup instead of silently changing project context.
  let spawnCwd = config.piSessionDir;
  if (config.piCwd) {
    const validated =
      (config.piAllowedCwds?.length ?? 0) > 0
        ? validateSessionCwd(config.piCwd, config.piAllowedCwds!)
        : null;
    if (!validated) throw new Error('WORKER_PI_CWD is not inside WORKER_PI_ALLOWED_CWDS');
    spawnCwd = validated;
  }
  // The shared profile may be mounted read-only; Pi needs a
  // writable agent dir for auth.json/settings locks (04.9e7a).
  // Copy the read-only configuration into a worker-local
  // runtime dir and spawn Pi against that, keeping the
  // profile itself untouched.
  const agentDirOptions: RuntimeAgentDirOptions = {
    allowedEndpoints: policy.allowedEndpoints,
    gatewayHost: process.env['WORKER_GATEWAY_HOST'] || 'host.docker.internal',
  };
  const agentDir = prepareRuntimeAgentDir(
    config.piAgentDir,
    join(homeDir, 'pi-agent'),
    agentDirOptions,
  );
  const grantStore = new GrantStore();
  const grantCheck: GrantCheck = options.grantCheck ?? grantStore;
  const leaseCheck: (expectedEpoch?: number) => boolean = options.fenceDir
    ? fenceLeaseCheck(options.fenceDir)
    : options.journalSnapshot !== undefined
      ? () => validateWorkerAccess(options.journalSnapshot!, options.fenceNonceHash ?? null)
      : (options.leaseCheck ?? fenceLeaseCheck(config.fenceDir ?? '/var/lib/argus/fence'));
  const sshProbe =
    config.sshTargetsFile && config.sshCredentialRoot
      ? createSshProbeHandler({
          targetsFile: config.sshTargetsFile,
          credentialRoot: config.sshCredentialRoot,
          proxy: config.sshProxy,
        })
      : undefined;
  const pi = new PiRpcProcess({
    piExecutable: config.piExecutable,
    argsPrefix: options.piArgsPrefix,
    agentDir,
    sessionDir: config.piSessionDir,
    cwd: spawnCwd,
    allowedCwds: config.piAllowedCwds,
    homeDir,
    trustProject: config.trustProject,
    defaultProvider: process.env['WORKER_PI_PROVIDER'] || undefined,
    modelAllowlist: policy.allowedModels,
    endpointAllowlist: policy.allowedEndpoints,
    toolGate: new ToolGate(grantCheck, {
      // Model tools may only touch the project roots, the
      // shared session store and memory; credential mounts,
      // certs and the filesystem root stay out of scope
      // (09.1a4). auth.json/models*.json are denied by
      // basename even inside an allowed root.
      allowedRoots: [
        ...new Set([
          // Project roots only: the profile root itself is
          // excluded so recursive searches cannot reach
          // auth.json/models*.json beside sessions/memory.
          ...(config.piAllowedCwds ?? []).filter((root) => root !== config.piAgentDir),
          config.piSessionDir,
          join(config.piAgentDir, 'memory'),
          // Reviewed resource trees only: the runtime agent
          // dir Pi actually loads (skills/extensions/prompts/
          // npm/git copies) and the matching profile
          // subtrees. Skill and runbook reads work directly;
          // auth.json/models*.json stay denied by basename
          // and .env values stay denied to model reads.
          agentDir,
          join(config.piAgentDir, 'skills'),
          join(config.piAgentDir, 'extensions'),
          join(config.piAgentDir, 'prompts'),
          join(config.piAgentDir, 'git'),
          spawnCwd,
        ]),
      ],
    }),
    sshProbe,
    extensionEnv: {
      // pi-memory resolves its store from PI_MEMORY_DIR;
      // point it at the shared profile memory mount so
      // browser and CLI memory writes are the same files
      // (09.3), instead of the worker-local home fallback.
      PI_MEMORY_DIR: join(config.piAgentDir, 'memory'),
      ...(process.env['ARGUS_MEMORY_FILE']
        ? { ARGUS_MEMORY_FILE: process.env['ARGUS_MEMORY_FILE'] }
        : {}),
    },
    // Tool effects re-verify live ownership at decision time
    // (04.9e2), not only at spawn/command admission.
    ownershipCheck: () => leaseCheck(),
  });
  const supervisor = new RunnerSupervisor(pi);
  // A Pi child exit must move the supervisor out of 'running',
  // or the ownership watch loop never respawns it (P.4a/P.4f).
  pi.onExit(() => supervisor.markCrashed());
  const serverConfig: ExecutionServerConfig = {
    ...config,
    certFile: config.executionCertFile,
    keyFile: config.executionKeyFile,
    journalDir: config.journalDir,
    memoryDir: join(config.piAgentDir, 'memory'),
    // Browser file/terminal/media parity over the allowed
    // project roots (06.1-06.3). File mutations are denied
    // until an approval channel exists (approve: () => false).
    fileService: new FileService({
      roots: config.piAllowedCwds?.length ? [...config.piAllowedCwds] : [spawnCwd],
      secret: randomUUID(),
      approve: () => false,
    }),
    terminalManager: new TerminalManager({
      roots: config.piAllowedCwds?.length ? [...config.piAllowedCwds] : [spawnCwd],
      authenticatedRecently: true,
    }),
    mediaStaging: new MediaStaging(join(config.journalDir, 'media')),
    gitService: new GitService({
      roots: config.piAllowedCwds?.length ? [...config.piAllowedCwds] : [spawnCwd],
      approve: () => false,
    }),
    leaseCheck,
    modelAllowlist: policy.allowedModels,
    allowedEndpoints: policy.allowedEndpoints,
    onShutdown: async () => {
      if (!(await supervisor.stop(2_000))) {
        throw new Error('pi child did not confirm exit; ownership release blocked');
      }
    },
    grants: grantStore,
    sshProbe,
  };
  const server = createExecutionServer(serverConfig, pi);
  return {
    server,
    supervisor,
    pi,
    /** Re-copy authoritative profile resources into the runtime
     *  agent dir (removing stale ones) before Pi (re)starts. */
    refreshAgentDir: () =>
      prepareRuntimeAgentDir(config.piAgentDir, join(homeDir, 'pi-agent'), agentDirOptions),
    /** Verify the fence/journal lease before spawning Pi. */
    verifyOwnership: () => {
      if (!leaseCheck()) {
        throw new Error('ownership lease not held; refusing to spawn Pi');
      }
    },
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await supervisor.stop(2_000);
    },
  };
}
