import { loadWorkerConfig } from './config.js';
import { createWorkerRuntime } from './runtime.js';

/**
 * Worker entry point (task 04.9b). Disabled by default. When
 * enabled, composition is fail-closed and throws synchronously
 * unless TLS material, a fingerprint allowlist, and a provider
 * policy are present; the lease check reads the ownership
 * journal snapshot from explicit environment values — absent
 * values deny.
 */
function main(): void {
  const config = loadWorkerConfig(process.env);
  if (!config.enabled) {
    console.log(`worker ${config.workerId} disabled (WORKER_ENABLED is not 'true')`);
    return;
  }
  const runtime = createWorkerRuntime(config, {
    leaseCheck: () => {
      if (process.env['WORKER_JOURNAL_STATE'] !== 'browser') return false;
      const nonce = process.env['WORKER_JOURNAL_NONCE_HASH'];
      return Boolean(nonce) && process.env['WORKER_FENCE_NONCE_HASH'] === nonce;
    },
  });
  void (async () => {
    await runtime.supervisor.start();
    await new Promise<void>((resolve, reject) => {
      runtime.server.once('error', reject);
      runtime.server.listen(config.executionPort, '127.0.0.1', resolve);
    });
    console.log(`worker ${config.workerId} listening on 127.0.0.1:${config.executionPort}`);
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
