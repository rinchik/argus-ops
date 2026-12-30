import { createGateway } from './gateway.js';
import { defaultEgressPolicy } from './policy.js';

/**
 * Egress gateway entry point (task 04.4). Disabled by default;
 * binds only the container port on the internal worker-egress
 * network (plus the gateway-only uplink used to reach
 * allowlisted host endpoints). No host port is ever published.
 */
function main(): void {
  if (process.env['EGRESS_ENABLED'] !== 'true') {
    console.log("egress gateway disabled (EGRESS_ENABLED is not 'true')");
    return;
  }
  const allowedModels = (process.env['EGRESS_ALLOWED_MODELS'] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const allowedPaths = (process.env['EGRESS_ALLOWED_PATHS'] ?? '/api/chat,/api/generate,/api/tags')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const allowedPorts = (process.env['EGRESS_ALLOWED_PORTS'] ?? '')
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
  const allowedConnectHosts = (process.env['EGRESS_ALLOWED_CONNECT_HOSTS'] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const allowedSshHosts = (process.env['EGRESS_ALLOWED_SSH_HOSTS'] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const allowedServiceHosts = (process.env['EGRESS_ALLOWED_SERVICE_HOSTS'] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const port = Number(process.env['EGRESS_PORT'] ?? '3128');
  const gateway = createGateway({
    policy: defaultEgressPolicy(),
    allowedModels,
    allowedPaths,
    allowedConnectHosts,
    allowedSshHosts,
    allowedServiceHosts,
    allowedPorts,
  });
  gateway.listen(port, '0.0.0.0', () => {
    console.log(`egress gateway listening on ${port}`);
  });
}

main();
