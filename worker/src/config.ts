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
  });
  if (!parsed.success) {
    throw new Error(
      `invalid worker configuration: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
    );
  }
  return parsed.data;
}
