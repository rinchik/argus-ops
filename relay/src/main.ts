import { loadRelayConfig } from './config.js';
import { createBridgeClient } from './bridge-client.js';

/**
 * Relay entry point (task 03.2a scaffold). Disabled by default;
 * with RELAY_ENABLED unset/false it reports and exits without
 * opening any connection or listener.
 */
function main(): void {
  const config = loadRelayConfig(process.env);
  if (!config.enabled) {
    console.log("relay disabled (RELAY_ENABLED is not 'true')");
    return;
  }
  const client = createBridgeClient(config);
  const result = client.connect();
  console.log(`relay connect to ${client.bridgeUrl}: ${result.reason}`);
}

main();
