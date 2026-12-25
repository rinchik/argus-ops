import { describe, expect, it } from 'vitest';
import {
  classifyInput,
  classifyRpcOperation,
  handleDisposition,
  shouldAutoRetry,
} from '../src/command-policy.js';

describe('command and retry classification (04.6a)', () => {
  it('allows reviewed slash commands and plain prompts', () => {
    expect(classifyInput('/help').verdict).toBe('allow');
    expect(classifyInput('summarize this file').verdict).toBe('allow');
  });

  it('denies shell shortcuts, uploads, installers, cloud ops, and unknown commands', () => {
    for (const input of [
      '!ls',
      '!!rm -rf /',
      '/share',
      '/bug report',
      '/install pkg',
      '/update',
      '/login',
      '/mystery-ext',
    ]) {
      expect(classifyInput(input).verdict).toBe('deny');
    }
  });

  it('allows only documented safe RPC operations', () => {
    expect(classifyRpcOperation('clear_queue').verdict).toBe('allow');
    expect(classifyRpcOperation('abort').verdict).toBe('allow');
    expect(classifyRpcOperation('prompt').verdict).toBe('deny');
    expect(classifyRpcOperation('set_model').verdict).toBe('deny');
  });

  it('maps prompt dispositions without starting tools for handled prompts', () => {
    expect(handleDisposition('started')).toEqual({ action: 'start' });
    expect(handleDisposition('queued')).toEqual({ action: 'queue' });
    expect(handleDisposition('handled')).toEqual({ action: 'record-only' });
  });

  it('caps automatic retry and never retries during an active run', () => {
    expect(shouldAutoRetry(1, false)).toBe(true);
    expect(shouldAutoRetry(2, false)).toBe(false);
    expect(shouldAutoRetry(1, true)).toBe(false);
  });
});
