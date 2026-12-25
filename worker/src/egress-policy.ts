import type { LocalProviderPolicy } from '@argus/runner-protocol';

/**
 * Egress allowlist (task 04.3; enforcement harness in 04.4).
 * Only exact allowlisted endpoint origins may be contacted by
 * the worker. Everything else — including model-management
 * paths and proxy CONNECT targets — is denied here so the
 * gateway can reuse one source of truth.
 */
export function isEgressAllowed(policy: LocalProviderPolicy, url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return policy.allowedEndpoints.includes(parsed.origin);
}
