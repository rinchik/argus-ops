import { loadWorkerConfig } from './config.js';
import { createWorkerRuntime } from './runtime.js';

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
