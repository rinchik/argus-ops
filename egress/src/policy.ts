/**
 * Egress policy (task 03.2a, ADR-0026). Only explicitly
 * allowlisted local/private hosts may be contacted; there is no
 * generic proxy, no CONNECT, and no credential forwarding. The
 * default allowlist covers the local inference host only.
 */
export interface EgressPolicy {
  readonly allowedHosts: readonly string[];
  isAllowed(url: string): boolean;
}

export function createEgressPolicy(allowedHosts: readonly string[]): EgressPolicy {
  const hosts = new Set(allowedHosts.map((host) => host.toLowerCase()));
  return {
    allowedHosts: [...hosts],
    isAllowed(url: string): boolean {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return false;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
      if (parsed.username || parsed.password) return false;
      return hosts.has(parsed.hostname.toLowerCase());
    },
  };
}

export function defaultEgressPolicy(env: NodeJS.ProcessEnv = process.env): EgressPolicy {
  const raw = env['EGRESS_ALLOWED_HOSTS'] ?? 'host.docker.internal';
  return createEgressPolicy(
    raw
      .split(',')
      .map((host) => host.trim())
      .filter(Boolean),
  );
}
