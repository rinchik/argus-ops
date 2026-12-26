import { loadRelayConfig } from './config.js';

/** The network service cannot be enabled until real dispatch and replay are wired. */
function main(): void {
  const config = loadRelayConfig(process.env);
  if (config.enabled) {
    throw new Error('Pi relay runtime integration incomplete; dispatch disabled');
  }
  console.log("relay disabled (RELAY_ENABLED is not 'true')");
}

main();
