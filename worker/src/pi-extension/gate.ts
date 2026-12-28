import { createHash } from 'node:crypto';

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
}

export type GateDecision =
  | { readonly verdict: 'allow'; readonly reason: 'safe-read' | 'grant' }
  | {
      readonly verdict: 'deny';
      readonly reason: 'unknown-tool' | 'grant-required' | 'grant-invalid' | 'credential-path';
    };

/** Credential/private-key locations a model tool call must
 *  never touch, even for auto-allowed read tools (04.9e7a). */
const CREDENTIAL_PATTERNS: readonly RegExp[] = [
  /(?:^|["'\s])(?:~\/|\/)?\.ssh\//i,
  /(?:^|["'\s])(?:~\/|\/)?\.aws\/(?:credentials|config)\b/i,
  /(?:^|["'\s])(?:~\/|\/)?\.kube\//i,
  /(?:^|["'\s])(?:~\/|\/)?\.gnupg\//i,
  /\bid_(?:rsa|ed25519|ecdsa|dsa)(?:\.pub)?\b/i,
  /BEGIN (?:OPENSSH|RSA|EC|DSA|PGP) PRIVATE KEY/i,
  /(?:^|["'\s])\/run\/secrets(?:\/|\b)/i,
  /(?:^|["'\s])\/var\/run\/docker\.sock\b/i,
  // Native worker mounts: SSH credential subtree (the targets
  // declaration is safe metadata), TLS identities, ownership
  // fence and journal must never be model-readable, even via
  // auto-allowed read tools (09.1a4.3).
  /(?:^|["'\s])\/ssh\/keys(?:\/|\b)/i,
  /(?:^|["'\s])\/run\/certs(?:\/|\b)/i,
  /(?:^|["'\s])\/pi-fence(?:\/|\b)/i,
  /(?:^|["'\s])\/pi-journal(?:\/|\b)/i,
  /(?:^|["'\s])\/var\/lib\/argus\/fence(?:\/|\b)/i,
  /ARGUS_TOOL_GATE_TOKEN/i,
  /ARGUS_WEB_SESSION_SECRET/i,
  /ARGUS_API_TOKEN/i,
];

function touchesCredentialPath(call: ToolCall): boolean {
  const serialized = JSON.stringify(call.args ?? {});
  return CREDENTIAL_PATTERNS.some((pattern) => pattern.test(serialized));
}

export const SAFE_READ_TOOLS = new Set(['read', 'grep', 'find', 'ls', 'ssh-diagnostic']);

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
  constructor(private readonly grants: GrantCheck) {}

  evaluate(call: ToolCall, runId?: string, epoch?: number): GateDecision {
    if (touchesCredentialPath(call)) {
      return { verdict: 'deny', reason: 'credential-path' };
    }
    if (SAFE_READ_TOOLS.has(call.name)) {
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
