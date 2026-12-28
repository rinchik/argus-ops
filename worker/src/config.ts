import { z } from 'zod';

/**
 * Worker configuration (task 03.2). Fail-closed and minimal: the
 * worker only knows its own identity, the Pi executable to use,
 * and the fake profile/session directories. Control-plane and
 * browser secrets (ARGUS_API_TOKEN, ARGUS_WEB_SESSION_SECRET,
 * Discord tokens) are never read or forwarded — V05/V06 secret
 * isolation is asserted in tests.
 */
export interface WorkerConfig {
  readonly workerId: string;
  readonly enabled: boolean;
  readonly piExecutable: string;
  readonly piAgentDir: string;
  readonly piSessionDir: string;
  readonly executionPort: number;
  readonly executionCertFile?: string;
  readonly executionKeyFile?: string;
  readonly allowedClientFingerprints: readonly string[];
  readonly journalDir: string;
  readonly profileManifest?: string;
  readonly fenceDir?: string;
  readonly sshOnly?: boolean;
  readonly sshTargetsFile?: string;
  readonly sshCredentialRoot?: string;
  readonly trustProject?: boolean;
  /** Validated project cwd for Pi (never the sessions dir). */
  readonly piCwd?: string;
  readonly piAllowedCwds?: readonly string[];
  /** Egress gateway `host:port` for SSH ProxyCommand tunnels.
   *  Unset means direct SSH connections (internal fixtures). */
  readonly sshProxy?: { readonly host: string; readonly port: number };
}

const ConfigSchema = z.object({
  workerId: z.string().min(1).max(200).default('worker-1'),
  enabled: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  piExecutable: z.string().min(1).default('pi'),
  piAgentDir: z.string().min(1).default('/var/lib/argus/pi-agent'),
  piSessionDir: z.string().min(1).default('/var/lib/argus/pi-sessions'),
  executionPort: z.number().int().min(1).max(65535).default(8092),
  executionCertFile: z.string().min(1).optional(),
  executionKeyFile: z.string().min(1).optional(),
  journalDir: z.string().min(1).default('/var/lib/argus/journal'),
  profileManifest: z.string().min(1).optional(),
  fenceDir: z.string().min(1).default('/var/lib/argus/fence'),
  sshOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  sshTargetsFile: z.string().min(1).optional(),
  sshCredentialRoot: z.string().min(1).optional(),
  trustProject: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  piCwd: z.string().min(1).optional(),
});

export function loadWorkerConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const port = env['WORKER_EXECUTION_PORT'] ? Number(env['WORKER_EXECUTION_PORT']) : undefined;
  const parsed = ConfigSchema.safeParse({
    workerId: env['WORKER_ID'],
    enabled: env['WORKER_ENABLED'],
    piExecutable: env['WORKER_PI_EXECUTABLE'],
    piAgentDir: env['WORKER_PI_AGENT_DIR'],
    piSessionDir: env['WORKER_PI_SESSION_DIR'],
    executionPort: port,
    executionCertFile: env['WORKER_EXECUTION_CERT_FILE'],
    executionKeyFile: env['WORKER_EXECUTION_KEY_FILE'],
    journalDir: env['WORKER_JOURNAL_DIR'],
    profileManifest: env['WORKER_PROFILE_MANIFEST'],
    fenceDir: env['WORKER_FENCE_DIR'],
    sshOnly: env['WORKER_SSH_ONLY'],
    sshTargetsFile: env['WORKER_SSH_TARGETS_FILE'],
    sshCredentialRoot: env['WORKER_SSH_CREDENTIAL_ROOT'],
    trustProject: env['WORKER_TRUST_PROJECT'],
    piCwd: env['WORKER_PI_CWD'],
  });
  if (!parsed.success) {
    throw new Error(
      `invalid worker configuration: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  const fingerprints = (env['WORKER_EXECUTION_CLIENT_FINGERPRINTS'] ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  const piAllowedCwds = (env['WORKER_PI_ALLOWED_CWDS'] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  let sshProxy: WorkerConfig['sshProxy'];
  if (env['WORKER_SSH_PROXY']) {
    const separator = env['WORKER_SSH_PROXY'].lastIndexOf(':');
    const host = env['WORKER_SSH_PROXY'].slice(0, separator);
    const port = Number(env['WORKER_SSH_PROXY'].slice(separator + 1));
    if (
      !host ||
      /\s/.test(host) ||
      host.startsWith('-') ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    ) {
      throw new Error('invalid WORKER_SSH_PROXY (expected host:port)');
    }
    sshProxy = { host, port };
  }
  return { ...parsed.data, allowedClientFingerprints: fingerprints, piAllowedCwds, sshProxy };
}
