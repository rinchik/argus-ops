import { z } from 'zod';

/**
 * Relay configuration (task 03.2a, ADR-0026). The relay holds only
 * bridge/execution client identities. It must never receive
 * profile paths, worker server credentials, browser secrets, or
 * API tokens — their presence in the environment is rejected
 * outright so a misconfigured Compose service fails closed.
 */
export interface RelayConfig {
  readonly enabled: boolean;
  readonly bridgeUrl: string;
  readonly bridgeClientCertFile: string;
  readonly bridgeClientKeyFile: string;
  readonly bridgeCaFile: string;
  readonly executionClientCertFile: string;
  readonly executionClientKeyFile: string;
  readonly executionCaFile: string;
  readonly workerUrl: string;
}

const FORBIDDEN_ENV_KEYS = [
  'WORKER_PI_AGENT_DIR',
  'WORKER_PI_SESSION_DIR',
  'WORKER_PI_EXECUTABLE',
  'PI_AGENT_DIR',
  'PI_SESSION_DIR',
  'ARGUS_API_TOKEN',
  'ARGUS_WEB_SESSION_SECRET',
  'ARGUS_DISCORD_TOKEN',
  'WORKER_EXECUTION_SERVER_CERT_FILE',
  'WORKER_EXECUTION_SERVER_KEY_FILE',
] as const;

const ConfigSchema = z.object({
  enabled: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  bridgeUrl: z.string().min(1).default('https://argus:8091'),
  bridgeClientCertFile: z.string().min(1).default('/run/secrets/relay-bridge-client-cert'),
  bridgeClientKeyFile: z.string().min(1).default('/run/secrets/relay-bridge-client-key'),
  bridgeCaFile: z.string().min(1).default('/run/secrets/bridge-ca'),
  executionClientCertFile: z.string().min(1).default('/run/secrets/relay-execution-client-cert'),
  executionClientKeyFile: z.string().min(1).default('/run/secrets/relay-execution-client-key'),
  executionCaFile: z.string().min(1).default('/run/secrets/execution-ca'),
  workerUrl: z.string().min(1).default('https://pi-worker:8092'),
});

export function loadRelayConfig(env: NodeJS.ProcessEnv): RelayConfig {
  for (const key of FORBIDDEN_ENV_KEYS) {
    if (env[key]) {
      throw new Error(`relay must not receive ${key}`);
    }
  }
  const parsed = ConfigSchema.safeParse({
    enabled: env['RELAY_ENABLED'],
    bridgeUrl: env['RELAY_BRIDGE_URL'],
    bridgeClientCertFile: env['RELAY_BRIDGE_CLIENT_CERT_FILE'],
    bridgeClientKeyFile: env['RELAY_BRIDGE_CLIENT_KEY_FILE'],
    bridgeCaFile: env['RELAY_BRIDGE_CA_FILE'],
    executionClientCertFile: env['RELAY_EXECUTION_CLIENT_CERT_FILE'],
    executionClientKeyFile: env['RELAY_EXECUTION_CLIENT_KEY_FILE'],
    executionCaFile: env['RELAY_EXECUTION_CA_FILE'],
    workerUrl: env['RELAY_WORKER_URL'],
  });
  if (!parsed.success) {
    throw new Error(
      `invalid relay configuration: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  if (parsed.data.enabled && !parsed.data.bridgeUrl.startsWith('https://')) {
    throw new Error('RELAY_BRIDGE_URL must use https:// when the relay is enabled');
  }
  return parsed.data;
}
