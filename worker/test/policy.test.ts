import { describe, expect, it } from 'vitest';
import { loadProviderPolicy, mapHostLoopbackEndpoint, validateRequest } from '../src/policy.js';
import { isEgressAllowed } from '../src/egress-policy.js';

const policy = loadProviderPolicy({
  WORKER_PROVIDER_ENDPOINTS: 'http://127.0.0.1:11434,http://host.docker.internal:11434',
  WORKER_PROVIDER_MODELS: 'muse-glimmer-1.5:30b-nvfp4',
  WORKER_PROVIDER_MODALITIES: 'text,vision',
} as NodeJS.ProcessEnv);

describe('local provider policy (04.3)', () => {
  it('allows an exact local endpoint with an allowlisted model', () => {
    expect(
      validateRequest(policy, {
        endpoint: 'http://127.0.0.1:11434',
        model: 'muse-glimmer-1.5:30b-nvfp4',
        kind: 'chat',
      }),
    ).toEqual({ ok: true });
  });

  it('denies cloud endpoints, unknown models, and suffix tricks', () => {
    expect(
      validateRequest(policy, {
        endpoint: 'https://api.openai.com/v1',
        model: 'muse-glimmer-1.5:30b-nvfp4',
        kind: 'chat',
      }).ok,
    ).toBe(false);
    expect(
      validateRequest(policy, {
        endpoint: 'http://127.0.0.1:11434',
        model: 'gpt-4o',
        kind: 'chat',
      }).ok,
    ).toBe(false);
    expect(
      validateRequest(policy, {
        endpoint: 'http://127.0.0.1:11434.evil.example',
        model: 'muse-glimmer-1.5:30b-nvfp4',
        kind: 'chat',
      }).ok,
    ).toBe(false);
  });

  it('denies auxiliary kinds, redirects, and unapproved fallbacks', () => {
    for (const kind of ['embedding', 'title', 'summary', 'discovery'] as const) {
      expect(
        validateRequest(policy, {
          endpoint: 'http://127.0.0.1:11434',
          model: 'muse-glimmer-1.5:30b-nvfp4',
          kind,
        }).ok,
      ).toBe(false);
    }
    expect(
      validateRequest(policy, {
        endpoint: 'http://127.0.0.1:11434',
        model: 'muse-glimmer-1.5:30b-nvfp4',
        kind: 'chat',
        isRedirect: true,
      }).ok,
    ).toBe(false);
    expect(
      validateRequest(policy, {
        endpoint: 'http://127.0.0.1:11434',
        model: 'muse-glimmer-1.5:30b-nvfp4',
        kind: 'chat',
        fallbackModel: 'cloud-model',
      }).ok,
    ).toBe(false);
  });

  it('maps host loopback endpoints to the worker gateway only', () => {
    expect(mapHostLoopbackEndpoint('http://127.0.0.1:11434/v1')).toBe(
      'http://host.docker.internal:11434/v1',
    );
    expect(mapHostLoopbackEndpoint('http://localhost:11434')).toBe(
      'http://host.docker.internal:11434/',
    );
    expect(mapHostLoopbackEndpoint('http://other:11434')).toBe('http://other:11434/');
  });

  it('egress allowlist is exact-origin only', () => {
    expect(isEgressAllowed(policy, 'http://127.0.0.1:11434/api/chat')).toBe(true);
    expect(isEgressAllowed(policy, 'http://127.0.0.1:11435/api/chat')).toBe(false);
    expect(isEgressAllowed(policy, 'not a url')).toBe(false);
  });
});
