import {
  LocalProviderPolicySchema,
  validateModelRequest,
  type LocalProviderPolicy,
  type ModelRequest,
  type ModelRequestVerdict,
} from '@argus/runner-protocol';

/**
 * Worker provider policy (task 04.3). Endpoints and models are
 * enumerated from explicit worker configuration only. Host
 * loopback service URLs (127.0.0.1) are mapped to the Docker
 * Desktop gateway host inside the worker only; host settings
 * on disk are never rewritten.
 */
export function loadProviderPolicy(env: NodeJS.ProcessEnv): LocalProviderPolicy {
  const parsed = LocalProviderPolicySchema.safeParse({
    allowedEndpoints: (env['WORKER_PROVIDER_ENDPOINTS'] ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    allowedModels: (env['WORKER_PROVIDER_MODELS'] ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
    allowedModalities: (env['WORKER_PROVIDER_MODALITIES'] ?? 'text')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  });
  if (!parsed.success) {
    throw new Error(
      `invalid provider policy: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`,
    );
  }
  return parsed.data;
}

export function validateRequest(
  policy: LocalProviderPolicy,
  request: ModelRequest,
): ModelRequestVerdict {
  return validateModelRequest(policy, request);
}

/** Map a host loopback service URL to its worker-reachable form. */
export function mapHostLoopbackEndpoint(url: string, gatewayHost = 'host.docker.internal'): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
      parsed.hostname = gatewayHost;
    }
    return parsed.toString();
  } catch {
    return url;
  }
}
