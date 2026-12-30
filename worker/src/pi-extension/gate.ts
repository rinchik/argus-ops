import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { posix } from 'node:path';

/**
 * Native Pi execution-point gate (task 04.6). Every tool call —
 * built-in, custom, extension-registered, or nested inside
 * another tool's execution — passes through this gate before
 * any effect. Reviewed read-only tools are auto-allowed;
 * everything else requires a valid one-use grant bound to the
 * exact canonical tool+args digest. Unknown tools are denied
 * by default; altered arguments never match a grant.
 */
export interface ToolCall {
  readonly toolCallId: string;
  readonly name: string;
  readonly args: unknown;
  readonly nested?: boolean;
}

export interface GrantCheck {
  /** Returns true exactly once for a matching, valid grant.
   *  runId scopes the grant to the active run (04.9e4) and
   *  epoch rejects stale-epoch grants (04.9e7b). */
  consume(digest: string, runId?: string, epoch?: number): boolean;
  /** When implemented, returns true once for a recorded
   *  operator denial of the exact digest, releasing a gate
   *  wait immediately. */
  isDenied?(digest: string, runId?: string, epoch?: number): boolean;
}

export type GateDecision =
  | { readonly verdict: 'allow'; readonly reason: 'safe-read' | 'grant' }
  | {
      readonly verdict: 'deny';
      readonly reason: 'unknown-tool' | 'grant-required' | 'grant-invalid' | 'credential-path';
    };

/** Absolute roots a model tool call must never touch, even for
 *  auto-allowed read tools (04.9e7a, 09.1a4). Includes the
 *  native worker mounts: SSH credential subtree (the targets
 *  declaration is safe metadata and is excepted below), TLS
 *  identities, ownership fence and journal, plus /proc and
 *  /sys, which expose process environments and key material. */
const DENIED_ROOTS: readonly string[] = [
  '/run/certs',
  '/ssh/keys',
  '/pi-fence',
  '/pi-journal',
  '/var/lib/argus/fence',
  '/proc',
  '/sys',
  '/run/secrets',
];

/** The one readable file under a denied parent: SSH target
 *  metadata carries no secrets. */
const ALLOWED_EXACT_PATHS: readonly string[] = ['/ssh/targets.json'];

const PRIVATE_KEY_HEADER = /BEGIN (?:OPENSSH|RSA|EC|DSA|PGP) PRIVATE KEY/i;
const SECRET_ENV_NAMES = /ARGUS_TOOL_GATE_TOKEN|ARGUS_WEB_SESSION_SECRET|ARGUS_API_TOKEN/;

/** Basenames that carry credentials or provider keys wherever they
 *  appear (09.1a4): the shared profile's auth.json and the
 *  model-registry stores. Pi reads these itself; a model tool
 *  never needs them. */
const SENSITIVE_BASENAMES = new Set(['auth.json', 'models-store.json', 'models.json']);

/** Env-var references that could leak worker/control-plane
 *  configuration (secrets, gate tokens, internal URLs). */
const SENSITIVE_ENV_REF = /^\$\{?(?:ARGUS|WORKER|RELAY|EGRESS|BRIDGE)_/;

function decodeOnce(value: string): string {
  if (!value.includes('%')) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Lexically canonicalize a path: collapse `//`, resolve `.`
 *  and `..` segments. This defeats `/run/./certs/...` and
 *  `/run/certs/../certs/...` aliases before the root check. */
function canonicalizePath(value: string): string {
  const decoded = decodeOnce(value);
  const expanded =
    decoded === '~'
      ? '/home/owner'
      : decoded.startsWith('~/')
        ? '/home/owner' + decoded.slice(1)
        : decoded;
  return posix.normalize(expanded);
}

function underRoot(path: string, root: string): boolean {
  return path === root || path.startsWith(root + '/');
}

export function isSecretEnvBasename(basename: string | undefined): boolean {
  if (!basename) return false;
  if (basename === '.env') return true;
  // .env.sample/.env.example/.env.template carry no values.
  return /^\.env\.(?!sample$|example$|template$)/.test(basename);
}

function isDeniedCanonical(path: string): boolean {
  if (ALLOWED_EXACT_PATHS.includes(path)) return false;
  const basename = path.split('/').filter(Boolean).at(-1);
  if (isSecretEnvBasename(basename)) return true;
  if (basename && SENSITIVE_BASENAMES.has(basename)) return true;
  if (DENIED_ROOTS.some((root) => underRoot(path, root))) return true;
  if (path === '/run/docker.sock' || path === '/var/run/docker.sock') return true;
  const segments = path.split('/').filter(Boolean);
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    if (segment === '.ssh' || segment === '.gnupg' || segment === '.kube') return true;
    if (segment === '.aws' && (segments[i + 1] === 'credentials' || segments[i + 1] === 'config'))
      return true;
    if (/^id_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?$/.test(segment)) return true;
  }
  return false;
}

function isDeniedPath(token: string): boolean {
  if (isDeniedCanonical(canonicalizePath(token))) return true;
  // Symlink traversal: a seemingly safe path that resolves into
  // a denied root is denied by its real target.
  try {
    if (isDeniedCanonical(canonicalizePath(realpathSync(token)))) return true;
  } catch {
    // Non-existent paths are judged lexically only.
  }
  return false;
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const entry of value) collectStrings(entry, out);
  } else if (value && typeof value === 'object') {
    for (const entry of Object.values(value as Record<string, unknown>)) collectStrings(entry, out);
  }
}

/** Split a shell-like string into candidate path tokens. */
function pathTokens(value: string): string[] {
  return value
    .split(/[\s'"`;&|<>(){}]+/)
    .map((token) => token.replace(/^[,(]+|[),;]+$/g, ''))
    .filter(Boolean);
}

/** Static (pre-glob) prefix of a path token: `/run/*` is
 *  judged by `/run`, so a recursive search over a parent of a
 *  denied root cannot smuggle the denied subtree through. */
function globPrefix(token: string): string {
  const index = token.search(/[*?[]/);
  return index === -1 ? token : token.slice(0, index);
}

/** When allowed roots are configured, a path token must stay
 *  inside them: absolute tokens by canonical and realpath
 *  form, relative tokens without `..` escapes, and no
 *  home/env indirection. This closes parent-directory
 *  recursive searches (`grep -r . /run`, `find / ...`) that
 *  only ever tested the named token itself. */
function isOutOfScopeToken(token: string, allowedRoots: readonly string[]): boolean {
  if (SENSITIVE_ENV_REF.test(token)) return true;
  if (token.startsWith('$HOME') || token.startsWith('${HOME}')) return true;
  if (token.startsWith('/')) {
    const prefix = globPrefix(token).replace(/\/$/, '') || '/';
    const canonical = canonicalizePath(prefix);
    if (
      !ALLOWED_EXACT_PATHS.includes(canonical) &&
      !allowedRoots.some((root) => underRoot(canonical, root))
    ) {
      return true;
    }
    try {
      const real = canonicalizePath(realpathSync(token));
      if (
        !ALLOWED_EXACT_PATHS.includes(real) &&
        !allowedRoots.some((root) => underRoot(real, root))
      ) {
        return true;
      }
    } catch {
      // Non-existent paths are judged lexically only.
    }
    return false;
  }
  // Relative path: any `..` segment can escape the cwd, and
  // the gate has no cwd context to resolve it safely.
  if (token.split(/[\\/]/).includes('..')) return true;
  if (token.startsWith('~')) return true;
  return false;
}

function touchesCredentialPath(call: ToolCall, allowedRoots?: readonly string[]): boolean {
  const strings: string[] = [];
  collectStrings(call.args ?? {}, strings);
  // ssh-diagnostic `command` is a remote path, validated
  // byte-identically against the target's approvedCommands
  // by the gate server; worker-local root scoping does not
  // apply to it (secret/env checks still do).
  const remoteCommand =
    call.name === 'ssh-diagnostic' &&
    typeof call.args === 'object' &&
    call.args !== null &&
    typeof (call.args as Record<string, unknown>)['command'] === 'string'
      ? ((call.args as Record<string, unknown>)['command'] as string)
      : null;
  for (const value of strings) {
    if (PRIVATE_KEY_HEADER.test(value) || SECRET_ENV_NAMES.test(value)) return true;
    // Environment dumps leak the gate token; never allow them
    // from a model tool, granted or not.
    if (pathTokens(value).some((token) => token === 'env' || token === 'printenv')) return true;
    // The value itself may be a path (read/grep/find args).
    if (isDeniedPath(value)) return true;
    if (pathTokens(value).some((token) => isDeniedPath(token))) return true;
    if (value === remoteCommand) continue;
    if (allowedRoots && pathTokens(value).some((token) => isOutOfScopeToken(token, allowedRoots))) {
      return true;
    }
  }
  return false;
}

/** Reviewed read-only subcommands of the installed Pi-hole
 *  skill script (its READ_ONLY set). Mutating subcommands
 *  still require an exact approval grant. */
const PIHOLE_READ_ONLY = new Set([
  'auth-test',
  'status',
  'version',
  'blocking',
  'summary',
  'stats',
  'queries',
  'history',
  'clients',
  'domains',
  'groups',
  'lists',
  'config',
  'local-records',
  'logs',
  'messages',
  'search',
  'info',
  'endpoints',
]);
const SSH_DIAG_READ_ONLY = new Set([
  'uptime',
  'whoami',
  'uname',
  'disk',
  'memory',
  'services',
  'service-status',
  'ftl-version',
  'ftl-check',
  'config-file',
  'gravity-info',
  'ftl-log',
  'dnsmasq-log',
  'webserver-log',
  'journal-ftl',
  'listening',
  'dns-test-local',
]);

const BASH_NO_PATH_DIAGNOSTICS = new Set([
  'whoami',
  'id',
  'pwd',
  'hostname',
  'uname',
  'date',
  'uptime',
  'nproc',
  'free',
  'df',
  'ps',
  'echo',
]);
const BASH_FILE_INSPECTION = new Set([
  'ls',
  'cat',
  'head',
  'tail',
  'wc',
  'grep',
  'find',
  'stat',
  'file',
  'du',
]);
const SHELL_METACHAR = /[;|&<>()$`\\"'\n\r{}*?~#]/;

/** A single, simple Bash command with no shell composition.
 *  Used only to decide auto-allow; credential checks run on
 *  every token first (except a skill script's private
 *  --env-file argument, consumed by the script itself). */
function tokenizeSimpleBash(command: string): string[] | null {
  if (!command || command.length > 2000) return null;
  const tokens = command.trim().split(/\s+/);
  if (tokens.length === 0 || tokens.length > 40) return null;
  for (const token of tokens) {
    if (SHELL_METACHAR.test(token) || token.split(/[\\/]/).includes('..')) return null;
  }
  return tokens;
}

function isDeniedPathExcludingEnv(token: string): boolean {
  const canonical = canonicalizePath(token);
  if (DENIED_ROOTS.some((root) => underRoot(canonical, root))) return true;
  if (canonical === '/run/docker.sock' || canonical === '/var/run/docker.sock') return true;
  const basename = canonical.split('/').filter(Boolean).at(-1);
  if (basename && SENSITIVE_BASENAMES.has(basename)) return true;
  try {
    const real = canonicalizePath(realpathSync(token));
    if (DENIED_ROOTS.some((root) => underRoot(real, root))) return true;
  } catch {
    // Non-existent paths are judged lexically only.
  }
  return false;
}

function pathTokenOk(token: string, allowedRoots: readonly string[] | undefined): boolean {
  if (token.startsWith('-')) {
    const eq = token.indexOf('=');
    if (eq === -1) return true;
    const value = token.slice(eq + 1);
    return !value || pathTokenOk(value, allowedRoots);
  }
  if (isDeniedPath(token)) return false;
  if (allowedRoots && isOutOfScopeToken(token, allowedRoots)) return false;
  return true;
}

function isAutoAllowedBash(call: ToolCall, allowedRoots?: readonly string[]): boolean {
  if (typeof call.args !== 'object' || call.args === null) return false;
  const command = (call.args as Record<string, unknown>)['command'];
  if (typeof command !== 'string' || command.length > 2000) return false;
  // `&&` chains of read-only segments (the shape models emit
  // after reading a skill: `cd <skill> && python3 scripts/…`)
  // auto-allow when every segment does; pipes, redirects,
  // `;`, subshells and other composition still require a grant.
  const segments = command.split(/\s*&&\s*/);
  if (segments.length === 0 || segments.length > 3) return false;
  let cwd: string | undefined;
  for (const [index, segment] of segments.entries()) {
    const tokens = tokenizeSimpleBash(segment);
    if (!tokens) return false;
    const head = tokens[0]!;
    if (head === 'cd') {
      if (index !== 0 || tokens.length !== 2 || !allowedRoots) return false;
      const dir = tokens[1]!;
      if (!dir.startsWith('/') || isDeniedPath(dir)) return false;
      if (!allowedRoots.some((root) => underRoot(canonicalizePath(dir), root))) return false;
      cwd = canonicalizePath(dir);
      continue;
    }
    if (!isAutoAllowedSegment(tokens, allowedRoots, cwd)) return false;
  }
  return true;
}

function isAutoAllowedSegment(
  tokens: string[],
  allowedRoots: readonly string[] | undefined,
  cwd?: string,
): boolean {
  const head = tokens[0]!;
  if (head === 'env' || head === 'printenv') return false;
  if (BASH_NO_PATH_DIAGNOSTICS.has(head)) {
    return tokens.slice(1).every((token) => token.startsWith('-') || !token.includes('/'));
  }
  if (BASH_FILE_INSPECTION.has(head)) {
    return tokens.slice(1).every((token) => pathTokenOk(token, allowedRoots));
  }
  if (head === 'python3') return isAutoAllowedSkillScript(tokens, allowedRoots, cwd);
  return false;
}

/** Reviewed skill scripts under an allowed skill root, read-only
 *  subcommands only. The script reads its own .env privately
 *  (cwd ./.env or an explicit --env-file inside allowed roots);
 *  the model never sees the values. */
function isAutoAllowedSkillScript(
  tokens: string[],
  allowedRoots?: readonly string[],
  cwd?: string,
): boolean {
  if (!allowedRoots || allowedRoots.length === 0) return false;
  const rawScript = tokens[1];
  if (!rawScript || !rawScript.endsWith('.py')) return false;
  // Relative script paths resolve against a preceding `cd`
  // into an allowed root (the skill's own invocation shape).
  const script =
    rawScript.startsWith('/') || !cwd ? rawScript : posix.normalize(`${cwd}/${rawScript}`);
  if (!script.startsWith('/')) return false;
  if (!script.split('/').includes('skills')) return false;
  if (isDeniedPath(script)) return false;
  if (!allowedRoots.some((root) => underRoot(canonicalizePath(script), root))) return false;
  const rest = tokens.slice(2);
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!;
    if (token === '--yes' || token === '--confirm' || token === '--base-url') return false;
    if (token === '--env-file') {
      const value = rest[i + 1];
      if (!value || !value.startsWith('/')) return false;
      // The .env basename denial protects model reads; a
      // script's private --env-file is consumed by the
      // script only, so check every other denied root here.
      if (isDeniedPathExcludingEnv(value)) return false;
      if (!allowedRoots.some((root) => underRoot(canonicalizePath(value), root))) return false;
      // Only a .env file may be passed privately; anything else
      // was already checked above, but keep the contract tight.
      if (!isSecretEnvBasename(value.split('/').filter(Boolean).at(-1))) return false;
      i += 1;
      continue;
    }
    if (token.startsWith('-')) {
      if (token.includes('=')) {
        const value = token.slice(token.indexOf('=') + 1);
        if (value.startsWith('/')) {
          if (isDeniedPath(value)) return false;
          if (!allowedRoots.some((root) => underRoot(canonicalizePath(value), root))) return false;
        }
      }
      continue;
    }
    if (isDeniedPath(token)) return false;
    if (allowedRoots && isOutOfScopeToken(token, allowedRoots)) return false;
  }
  const basename = script.split('/').filter(Boolean).at(-1);
  const subcommand = rest.find((token) => !token.startsWith('-'));
  if (basename === 'pihole.py') {
    if (!subcommand || !PIHOLE_READ_ONLY.has(subcommand)) return false;
    if (subcommand === 'export' && rest.includes('--output')) return false;
    return true;
  }
  if (basename === 'ssh_diag.py') {
    if (!subcommand || !SSH_DIAG_READ_ONLY.has(subcommand)) return false;
    const hostIndex = rest.indexOf('--host');
    if (hostIndex !== -1 && !/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+$/.test(rest[hostIndex + 1] ?? ''))
      return false;
    return true;
  }
  return false;
}

export const SAFE_READ_TOOLS = new Set(['read', 'grep', 'find', 'ls', 'ssh-diagnostic']);

/** Existing pi-memory extension hooks (09.3). These write
 *  only to the shared profile memory directory — normal
 *  shared-profile use, not an arbitrary effect — so they
 *  are auto-allowed after the credential-path check. */
export const MEMORY_TOOLS = new Set([
  'memory_write',
  'memory_read',
  'memory_search',
  'memory_forget',
  'memory_restore',
  'scratchpad',
]);

export function toolCallDigest(call: Pick<ToolCall, 'name' | 'args'>): string {
  return createHash('sha256')
    .update(JSON.stringify({ name: call.name, args: canonicalize(call.args) }), 'utf8')
    .digest('hex');
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }
  return value;
}

export class ToolGate {
  constructor(
    private readonly grants: GrantCheck,
    private readonly options: { readonly allowedRoots?: readonly string[] } = {},
  ) {}

  isDeniedCall(call: ToolCall, runId?: string, epoch?: number): boolean {
    return this.grants.isDenied?.(toolCallDigest(call), runId, epoch) ?? false;
  }

  evaluate(call: ToolCall, runId?: string, epoch?: number): GateDecision {
    // Reviewed read-only Bash diagnostics and skill-script
    // reads auto-allow without a grant wait; the classifier
    // itself rejects credential, out-of-scope and mutating
    // forms, so a .env passed only as a script's private
    // --env-file never reaches the model.
    if (call.name === 'bash' && isAutoAllowedBash(call, this.options.allowedRoots)) {
      return { verdict: 'allow', reason: 'safe-read' };
    }
    if (touchesCredentialPath(call, this.options.allowedRoots)) {
      return { verdict: 'deny', reason: 'credential-path' };
    }
    if (SAFE_READ_TOOLS.has(call.name)) {
      return { verdict: 'allow', reason: 'safe-read' };
    }
    if (MEMORY_TOOLS.has(call.name)) {
      return { verdict: 'allow', reason: 'safe-read' };
    }
    // Unknown tools and state-changing tools alike: only a
    // one-use grant for the exact digest permits execution.
    // Nested calls get no exemption.
    const digest = toolCallDigest(call);
    return this.grants.consume(digest, runId, epoch)
      ? { verdict: 'allow', reason: 'grant' }
      : { verdict: 'deny', reason: 'grant-invalid' };
  }
}
