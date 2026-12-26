import { loadWorkerConfig } from './config.js';

/** The network service cannot be enabled until the live runtime is wired and qualified. */
function main(): void {
  const config = loadWorkerConfig(process.env);
  if (config.enabled) {
    throw new Error('Pi worker runtime integration incomplete; profile attachment disabled');
  }
  console.log(`worker ${config.workerId} disabled (WORKER_ENABLED is not 'true')`);
}

main();
