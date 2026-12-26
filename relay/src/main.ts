import { existsSync } from 'node:fs';
import { loadRelayConfig } from './config.js';
import { createBridgeClient } from './bridge-client.js';
import { createExecutionClient } from './execution-client.js';
import { RelayRuntime } from './runtime.js';

/** Relay entry point (task 04.9c). Disabled by default. When
 *  enabled, all TLS identities must exist on disk before the
 *  dispatch loop starts; the relay never listens. */
function main(): void {
  const config = loadRelayConfig(process.env);
  if (!config.enabled) {
    console.log("relay disabled (RELAY_ENABLED is not 'true')");
    return;
  }
  const required = [
    config.bridgeClientCertFile,
    config.bridgeClientKeyFile,
    config.bridgeCaFile,
    config.executionClientCertFile,
    config.executionClientKeyFile,
    config.executionCaFile,
  ];
  const missing = required.filter((file) => !existsSync(file));
  if (missing.length > 0) {
    throw new Error(`relay TLS identities are missing: ${missing.join(', ')}`);
  }
  const epoch = Number(process.env['RELAY_EPOCH'] ?? '0');
  const runtime = new RelayRuntime({
    workerId: process.env['RELAY_WORKER_ID'] ?? 'worker-1',
    epoch: Number.isInteger(epoch) ? epoch : 0,
    bridge: createBridgeClient(config),
    execution: createExecutionClient({
      workerUrl: config.workerUrl,
      certFile: config.executionClientCertFile,
      keyFile: config.executionClientKeyFile,
      caFile: config.executionCaFile,
    }),
  });
  void runtime.start().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
  const shutdown = (): void => {
    runtime.stop();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
