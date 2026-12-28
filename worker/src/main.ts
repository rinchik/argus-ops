import { loadWorkerConfig } from './config.js';
import { createWorkerRuntime } from './runtime.js';
import { createExecutionServer } from './execution-server.js';
import { createSshProbeHandler } from './ssh/execution.js';
import { fenceLeaseCheck } from './ownership.js';
import type { PiProcess } from './pi-process.js';

/**
 * Worker entry point (task 04.9b2). Disabled by default. When
 * enabled, composition is fail-closed (TLS material, fingerprint
 * allowlist, non-empty provider allowlists, manifest when
 * configured) and ownership is verified from the actual
 * cooperative fence + durable journal in `WORKER_FENCE_DIR`
 * before Pi is spawned — never from environment snapshots.
 * Every command re-verifies the lease with its request epoch.
 */
function main(): void {
  const config = loadWorkerConfig(process.env);
  if (!config.enabled) {
    console.log(`worker ${config.workerId} disabled (WORKER_ENABLED is not 'true')`);
    return;
  }
  if (config.sshOnly) {
    // Diagnostics-only worker (09.0b): typed execution server
    // with SSH probes only. mTLS is required; every command
    // still re-verifies the cooperative fence.
    const targetsFile = config.sshTargetsFile;
    const credentialRoot = config.sshCredentialRoot;
    const fenceDir = config.fenceDir;
    if (
      !config.executionCertFile ||
      !config.executionKeyFile ||
      !config.allowedClientFingerprints.length
    ) {
      throw new Error('ssh-only mode requires mTLS cert, key and execution client fingerprints');
    }
    if (!targetsFile || !credentialRoot || !fenceDir) {
      throw new Error(
        'ssh-only worker requires WORKER_SSH_TARGETS_FILE, WORKER_SSH_CREDENTIAL_ROOT, and WORKER_FENCE_DIR',
      );
    }
    const noPi: PiProcess = {
      id: 'no-pi',
      submitTurn: () => Promise.reject(new Error('ssh-only worker does not run Pi')),
      abort: () => undefined,
      onEvent: () => () => undefined,
    };
    const server = createExecutionServer(
      {
        ...config,
        workerId: config.workerId,
        journalDir: config.journalDir,
        certFile: config.executionCertFile,
        keyFile: config.executionKeyFile,
        allowedClientFingerprints: config.allowedClientFingerprints,
        leaseCheck: fenceLeaseCheck(fenceDir),
        sshProbe: createSshProbeHandler({ targetsFile, credentialRoot }),
      },
      noPi,
    );
    void new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.executionPort, '0.0.0.0', resolve);
    })
      .then(() =>
        console.log(
          `ssh-only worker ${config.workerId} listening on 0.0.0.0:${config.executionPort}`,
        ),
      )
      .catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
      });
    return;
  }
  const runtime = createWorkerRuntime(config, { fenceDir: config.fenceDir });
  void (async () => {
    // Ownership is granted by the browser after the worker is
    // up; wait (polling the real fence) instead of exiting, so
    // a worker started before acquire becomes usable.
    for (;;) {
      try {
        runtime.verifyOwnership();
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
    // Refresh authoritative settings/extensions now that
    // ownership is held, so first acquire never serves a
    // copy made before the CLI released the profile (09.1a4).
    runtime.refreshAgentDir();
    await runtime.supervisor.start();
    await new Promise<void>((resolve, reject) => {
      runtime.server.once('error', reject);
      // Bind all container interfaces so the relay can reach the
      // worker over the internal `execution` network. Compose
      // publishes no host port for this service.
      runtime.server.listen(config.executionPort, '0.0.0.0', resolve);
    });
    console.log(
      `worker ${config.workerId} listening on 0.0.0.0:${config.executionPort} (internal network only)`,
    );
    // Reacquire after a clean release: the shutdown command
    // drains Pi, but the execution server stays up. Watch the
    // real fence and restart Pi when browser ownership returns
    // (09.0c3); release itself is driven by the shutdown op.
    const watchOwnership = async (): Promise<void> => {
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        try {
          runtime.verifyOwnership();
        } catch {
          continue;
        }
        if (runtime.supervisor.currentState !== 'running') {
          try {
            // Refresh authoritative resources (09.1a1) while Pi
            // is stopped, so reacquire never serves stale state.
            runtime.refreshAgentDir();
            await runtime.supervisor.start();
          } catch {
            // Retry on the next poll; never exit on a transient
            // fence or spawn failure.
          }
        }
      }
    };
    void watchOwnership();
    const shutdown = (): void => {
      void runtime.stop().then(() => process.exit(0));
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  })().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}

main();
