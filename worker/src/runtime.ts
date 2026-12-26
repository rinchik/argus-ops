import { mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import type { WorkerConfig } from './config.js';
import { createExecutionServer, type ExecutionServerConfig } from './execution-server.js';
import { PiRpcProcess } from './pi-rpc.js';
import { RunnerSupervisor } from './supervisor.js';
import { ToolGate, type GrantCheck } from './pi-extension/gate.js';
import { loadProviderPolicy } from './policy.js';
import { validateWorkerAccess, type JournalSnapshot } from './profile-ownership.js';

export interface WorkerRuntimeOptions {
  /** Test shim: arguments placed before the Pi flags. */
  readonly piArgsPrefix?: readonly string[];
  /** Verified ownership lease, re-checked at effect time. */
  readonly leaseCheck: () => boolean;
  /** One-use tool grants; defaults to denying every non-safe-read tool. */
  readonly grantCheck?: GrantCheck;
  readonly journalSnapshot?: JournalSnapshot;
  readonly fenceNonceHash?: string | null;
  readonly homeDir?: string;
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
): { server: Server; supervisor: RunnerSupervisor; pi: PiRpcProcess; stop: () => Promise<void> } {
  if (!config.executionCertFile || !config.executionKeyFile) {
    throw new Error('worker runtime requires execution TLS material (cert and key)');
  }
  if (config.allowedClientFingerprints.length === 0) {
    throw new Error('worker runtime requires a non-empty client fingerprint allowlist');
  }
  const policy = loadProviderPolicy(process.env);
  const homeDir = options.homeDir ?? '/var/lib/argus/home';
  mkdirSync(config.piSessionDir, { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  const grantCheck: GrantCheck = options.grantCheck ?? { consume: () => false };
  const pi = new PiRpcProcess({
    piExecutable: config.piExecutable,
    argsPrefix: options.piArgsPrefix,
    agentDir: config.piAgentDir,
    sessionDir: config.piSessionDir,
    cwd: config.piSessionDir,
    homeDir,
    toolGate: new ToolGate(grantCheck),
  });
  const leaseCheck =
    options.journalSnapshot !== undefined
      ? () => validateWorkerAccess(options.journalSnapshot!, options.fenceNonceHash ?? null)
      : options.leaseCheck;
  const serverConfig: ExecutionServerConfig = {
    ...config,
    certFile: config.executionCertFile,
    keyFile: config.executionKeyFile,
    journalDir: config.journalDir,
    leaseCheck,
    modelAllowlist: policy.allowedModels,
  };
  const server = createExecutionServer(serverConfig, pi);
  const supervisor = new RunnerSupervisor(pi);
  return {
    server,
    supervisor,
    pi,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await supervisor.stop(2_000);
    },
  };
}
