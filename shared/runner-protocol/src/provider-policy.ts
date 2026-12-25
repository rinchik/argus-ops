import { z } from 'zod';

/**
 * Local provider policy (task 04.3). All inference must target
 * an explicitly configured local/private endpoint with an
 * allowlisted model. Auxiliary request kinds (embeddings,
 * title/summary generation, model discovery) are denied by
 * default; redirects and fallbacks are validated against the
 * same allowlist. Exact endpoint origins only — no suffix or
 * prefix matching.
 */
export const LocalProviderPolicySchema = z.object({
  allowedEndpoints: z.array(z.string().url()),
  allowedModels: z.array(z.string().min(1)),
  allowedModalities: z.array(z.enum(['text', 'vision'])),
});

export type LocalProviderPolicy = z.infer<typeof LocalProviderPolicySchema>;

export const ModelRequestKindSchema = z.enum([
  'chat',
  'embedding',
  'title',
  'summary',
  'discovery',
]);

export interface ModelRequest {
  readonly endpoint: string;
  readonly model: string;
  readonly kind: 'chat' | 'embedding' | 'title' | 'summary' | 'discovery';
  readonly modality?: 'text' | 'vision';
  readonly fallbackModel?: string;
  readonly isRedirect?: boolean;
}

export type ModelRequestVerdict =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

export function validateModelRequest(
  policy: LocalProviderPolicy,
  request: ModelRequest,
): ModelRequestVerdict {
  if (request.kind !== 'chat') {
    return { ok: false, reason: `auxiliary request kind '${request.kind}' is denied` };
  }
  if (request.isRedirect) {
    return { ok: false, reason: 'redirected model requests are denied' };
  }
  if (!policy.allowedEndpoints.includes(request.endpoint)) {
    return { ok: false, reason: 'endpoint is not in the local allowlist' };
  }
  if (!policy.allowedModels.includes(request.model)) {
    return { ok: false, reason: 'model is not in the local allowlist' };
  }
  if (request.fallbackModel && !policy.allowedModels.includes(request.fallbackModel)) {
    return { ok: false, reason: 'fallback model is not in the local allowlist' };
  }
  const modality = request.modality ?? 'text';
  if (!policy.allowedModalities.includes(modality)) {
    return { ok: false, reason: `modality '${modality}' is not allowed` };
  }
  return { ok: true };
}
