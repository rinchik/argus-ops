import { loadWorkerConfig } from './config.js';
import { assertMountManifest, loadMountManifest } from './mount-policy.js';
import { createExecutionServer } from './execution-server.js';

/**
 * Worker entry point (task 03.2 scaffold). Disabled by default:
 * with WORKER_ENABLED unset/false it reports its identity and
 * exits without binding a port. Binding happens only under
 * explicit enablement in the Compose worker service.
 */
function main(): void {
  const config = loadWorkerConfig(process.env);
  if (config.profileManifest) {
    assertMountManifest(loadMountManifest(config.profileManifest));
  }
  if (!config.enabled) {
    console.log(`worker ${config.workerId} disabled (WORKER_ENABLED is not 'true')`);
    return;
  }
  const server = createExecutionServer({
    ...config,
    certFile: config.executionCertFile,
    keyFile: config.executionKeyFile,
  });
  server.listen(config.executionPort, '127.0.0.1', () => {
    console.log(`worker ${config.workerId} listening on 127.0.0.1:${config.executionPort}`);
  });
}

main();
