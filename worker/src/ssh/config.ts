import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { z } from 'zod';

/**
 * Scoped SSH targets (09.0a). Operator-declared, exact
 * alias → host/port/user/identity mapping. No discovery,
 * no shell interpolation, no forwarding. Identity and
 * known-hosts files live under a declared credential
 * root and must be non-symlink, worker-owned, mode 0400.
 */

const remotePath = z
  .string()
  .min(1)
  .max(200)
  .regex(/^\/[A-Za-z0-9._/-]+$/, 'remote path must be an absolute, shell-safe path')
  .refine((value) => !value.split('/').includes('..'), 'remote path must not contain ..');

export const SshTargetSchema = z
  .object({
    alias: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    host: z.string().min(1).max(253),
    address: z
      .string()
      .min(1)
      .max(64)
      .refine(
        (value) => !/\s/.test(value) && !value.startsWith('-'),
        'address must be a single token',
      ),
    port: z.number().int().min(1).max(65535),
    username: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
    identityRef: z.string().min(1).max(200),
    knownHostsRef: z.string().min(1).max(200),
    /** Per-target read-only diagnostic paths (09.1a3). */
    diagnostics: z
      .object({ healthFile: remotePath.optional(), logFile: remotePath.optional() })
      .strict()
      .optional(),
    /** Exact remote commands an operator approved verbatim (09.1a3).
     *  The worker runs only a byte-identical member of this list. */
    approvedCommands: z
      .array(
        z
          .string()
          .min(1)
          .max(500)
          .refine((value) => !/[\n\r\0]/.test(value), 'approved command must be a single line'),
      )
      .max(16)
      .optional(),
  })
  .strict();

export type SshTarget = z.infer<typeof SshTargetSchema>;

export const SshTargetsSchema = z
  .object({ targets: z.array(SshTargetSchema).min(1).max(16) })
  .strict();

export function loadSshTargets(file: string): SshTarget[] {
  const parsed = SshTargetsSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error('invalid SSH target declaration');
  const aliases = new Set<string>();
  for (const target of parsed.data.targets) {
    if (aliases.has(target.alias)) throw new Error(`duplicate SSH alias ${target.alias}`);
    aliases.add(target.alias);
  }
  return parsed.data.targets;
}

/** Resolve a declared ref inside the credential root.
 *  Rejects traversal, symlinks, and non-regular files. */
export function resolveCredentialPath(credentialRoot: string, ref: string): string {
  const root = realpathSync(credentialRoot);
  const candidate = resolve(root, ref);
  if (!candidate.startsWith(root + sep)) throw new Error('credential ref escapes credential root');
  try {
    if (lstatSync(candidate).isSymbolicLink()) throw new Error('credential ref is a symlink');
  } catch (error) {
    if (error instanceof Error && error.message === 'credential ref is a symlink') throw error;
    throw new Error('credential ref does not resolve');
  }
  let real: string;
  try {
    real = realpathSync(candidate);
  } catch {
    throw new Error('credential ref does not resolve');
  }
  if (!real.startsWith(root + sep))
    throw new Error('credential ref is a symlink escaping the root');
  const stat = statSync(real);
  if (!stat.isFile()) throw new Error('credential ref is not a regular file');
  const uid = process.getuid?.();
  if (uid !== undefined && stat.uid !== uid)
    throw new Error('credential file must be owned by the worker');
  const mode = stat.mode & 0o777;
  if (mode & 0o077) throw new Error('credential file mode must be 0400');
  return real;
}

export interface SshConfigOptions {
  readonly credentialRoot: string;
  readonly configDir: string;
  /** Egress gateway for the raw-CONNECT SSH tunnel (09.1a4).
   *  When set, ssh connects via ProxyCommand; otherwise direct. */
  readonly proxy?: { readonly host: string; readonly port: number };
}

/** Render a minimal, hardened client config for one target. */
export function renderSshConfig(target: SshTarget, options: SshConfigOptions): string {
  const identity = resolveCredentialPath(options.credentialRoot, target.identityRef);
  const knownHosts = resolveCredentialPath(options.credentialRoot, target.knownHostsRef);
  if (options.proxy) {
    if (!options.proxy.host || /\s/.test(options.proxy.host) || options.proxy.host.startsWith('-'))
      throw new Error('invalid SSH proxy host');
    if (
      !Number.isInteger(options.proxy.port) ||
      options.proxy.port < 1 ||
      options.proxy.port > 65535
    )
      throw new Error('invalid SSH proxy port');
  }
  return [
    `Host ${target.alias}`,
    `    HostName ${target.address}`,
    // The scoped known_hosts is provisioned keyed by alias
    // (as the Mac trusts it), not by address: look the host
    // key up under the alias so strict checking actually
    // finds the pinned key instead of failing closed.
    `    HostKeyAlias ${target.alias}`,
    `    Port ${target.port}`,
    `    User ${target.username}`,
    `    IdentityFile ${identity}`,
    '    IdentitiesOnly yes',
    '    BatchMode yes',
    '    StrictHostKeyChecking yes',
    `    UserKnownHostsFile ${knownHosts}`,
    '    GlobalKnownHostsFile /dev/null',
    '    CheckHostIP no',
    ...(options.proxy
      ? [
          // %h/%p expand to HostName/Port for the declared target.
          `    ProxyCommand node /app/worker/dist/ssh-proxy.js ${options.proxy.host} ${options.proxy.port} %h %p`,
        ]
      : ['    ProxyCommand none']),
    '    ProxyJump none',
    '    ForwardAgent no',
    '    ForwardX11 no',
    '    ForwardX11Trusted no',
    '    RequestTTY no',
    '    ConnectTimeout 10',
    '    ServerAliveInterval 5',
    '    ServerAliveCountMax 2',
    '',
  ].join('\n');
}
