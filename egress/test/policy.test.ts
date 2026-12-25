import { describe, expect, it } from 'vitest';
import { createEgressPolicy, defaultEgressPolicy } from '../src/policy.js';

describe('egress policy (03.2a)', () => {
  it('allows only allowlisted local hosts', () => {
    const policy = createEgressPolicy(['host.docker.internal', 'ollama']);
    expect(policy.isAllowed('http://host.docker.internal:11434/api/tags')).toBe(true);
    expect(policy.isAllowed('http://ollama:11434/api/generate')).toBe(true);
    expect(policy.isAllowed('https://example.com/')).toBe(false);
    expect(policy.isAllowed('http://192.168.0.102:11434/')).toBe(false);
  });

  it('rejects non-http schemes, embedded credentials, and bad URLs', () => {
    const policy = createEgressPolicy(['host.docker.internal']);
    expect(policy.isAllowed('ftp://host.docker.internal/')).toBe(false);
    expect(policy.isAllowed('http://user:pass@host.docker.internal/')).toBe(false);
    expect(policy.isAllowed('not a url')).toBe(false);
  });

  it('defaults to the local inference host only', () => {
    const policy = defaultEgressPolicy({} as NodeJS.ProcessEnv);
    expect(policy.allowedHosts).toEqual(['host.docker.internal']);
  });
});
