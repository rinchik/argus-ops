import { mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import type { WorkerConfig } from './config.js';
import { createExecutionServer, type ExecutionServerConfig } from './execution-server.js';
import { PiRpcProcess } from './pi-rpc.js';
import { RunnerSupervisor } from './supervisor.js';
import { ToolGate, type GrantCheck } from './pi-extension/gate.js';
import { GrantStore } from './grant-store.js';
import { loadProviderPolicy } from './policy.js';
import { validateWorkerAccess, type JournalSnapshot } from './profile-ownership.js';
import { fenceLeaseCheck } from './ownership.js';
import { assertMountManifest, loadMountManifest } from './mount-policy.js';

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
  if (policy.allowedEndpoints.length === 0 || policy.allowedModels.length === 0) {
    throw new Error('worker runtime requires non-empty provider endpoint and model allowlists');
  }
  const homeDir = options.homeDir ?? '/var/lib/argus/home';
  mkdirSync(config.piSessionDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  const grantStore = new GrantStore();
  const grantCheck: GrantCheck = options.grantCheck ?? grantStore;
  const leaseCheck: (expectedEpoch?: number) => boolean = options.fenceDir
    ? fenceLeaseCheck(options.fenceDir)
    : options.journalSnapshot !== undefined
      ? () => validateWorkerAccess(options.journalSnapshot!, options.fenceNonceHash ?? null)
      : (options.leaseCheck ?? fenceLeaseCheck(config.fenceDir ?? '/var/lib/argus/fence'));
  const pi = new PiRpcProcess({
    piExecutable: config.piExecutable,
    argsPrefix: options.piArgsPrefix,
    agentDir: config.piAgentDir,
    sessionDir: config.piSessionDir,
    cwd: config.piSessionDir,
    homeDir,
    trustProject: config.trustProject,
    defaultProvider: process.env['WORKER_PI_PROVIDER'] || undefined,
    modelAllowlist: policy.allowedModels,
    endpointAllowlist: policy.allowedEndpoints,
    toolGate: new ToolGate(grantCheck),
    // Tool effects re-verify live ownership at decision time
    // (04.9e2), not only at spawn/command admission.
    ownershipCheck: () => leaseCheck(),
  });
  const supervisor = new RunnerSupervisor(pi);
  const serverConfig: ExecutionServerConfig = {
    ...config,
    certFile: config.executionCertFile,
    keyFile: config.executionKeyFile,
    journalDir: config.journalDir,
    leaseCheck,
    modelAllowlist: policy.allowedModels,
    onShutdown: () => supervisor.stop(2_000),
    grants: grantStore,
  };
  const server = createExecutionServer(serverConfig, pi);
  return {
    server,
    supervisor,
    pi,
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
