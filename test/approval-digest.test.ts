import { describe, expect, it } from 'vitest';
import { approvalDigest } from '../src/approvals/digest.js';
import { toolCallDigest } from '../worker/src/pi-extension/gate.js';

describe('approval digest parity (04.9e7b)', () => {
  it('matches the worker gate digest for the same tool+args', () => {
    const args = { command: 'touch marker', nested: { b: 1, a: 2 } };
    expect(approvalDigest('bash', args)).toBe(toolCallDigest({ name: 'bash', args }));
  });

  it('is sensitive to argument changes and key order independent', () => {
    expect(approvalDigest('bash', { a: 1, b: 2 })).toBe(approvalDigest('bash', { b: 2, a: 1 }));
    expect(approvalDigest('bash', { command: 'touch a' })).not.toBe(
      approvalDigest('bash', { command: 'touch b' }),
    );
  });
});
