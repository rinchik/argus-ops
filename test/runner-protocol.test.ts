import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  isCursorAfter,
  isCurrentEpoch,
  parseEvent,
  parseRequest,
  parseResponse,
  validDeltaEvent,
  validDoneEvent,
  validRegisterRequest,
  validSubmitRequest,
  validSubmitResponse,
} from '../shared/runner-protocol/src/index.js';

const asJson = (value: unknown): string => JSON.stringify(value);

describe('runner protocol (03.1)', () => {
  it('accepts valid register, submit, response, and event fixtures', () => {
    expect(parseRequest(asJson(validRegisterRequest))).toMatchObject({ op: 'register' });
    expect(parseRequest(asJson(validSubmitRequest))).toMatchObject({ op: 'submit' });
    expect(parseResponse(asJson(validSubmitResponse))).toMatchObject({ op: 'submit' });
    expect(parseEvent(asJson(validDeltaEvent))).toMatchObject({ type: 'run.delta' });
    expect(parseEvent(asJson(validDoneEvent))).toMatchObject({ type: 'run.done' });
  });

  it('accepts message round-boundary events and rejects payloads on them', () => {
    const { digest: _digest, ...base } = validDoneEvent;
    expect(parseEvent(asJson({ ...base, type: 'run.message_start' }))).toMatchObject({
      type: 'run.message_start',
    });
    expect(parseEvent(asJson({ ...base, type: 'run.message_end' }))).toMatchObject({
      type: 'run.message_end',
    });
    expect(() => parseEvent(asJson({ ...base, type: 'run.message_end', text: 'leak' }))).toThrow(
      /validation/,
    );
  });

  it('rejects malformed JSON, unknown ops, and unknown fields', () => {
    expect(() => parseRequest('{not json')).toThrow(/not valid JSON/);
    expect(() => parseRequest(asJson({ ...validRegisterRequest, op: 'explode' }))).toThrow(
      /validation/,
    );
    expect(() => parseRequest(asJson({ ...validSubmitRequest, shell: 'rm -rf /' }))).toThrow(
      /validation/,
    );
  });

  it('rejects oversized envelopes before parsing', () => {
    const huge = asJson({ ...validSubmitRequest, prompt: 'x'.repeat(LIMITS.maxPromptChars + 1) });
    expect(() => parseRequest(huge)).toThrow(/validation/);
    const oversized = ' '.repeat(LIMITS.maxEnvelopeBytes + 1);
    expect(() => parseRequest(oversized)).toThrow(/size limit/);
  });

  it('rejects wrong protocol versions and malformed digests', () => {
    expect(() => parseRequest(asJson({ ...validRegisterRequest, protocolVersion: 2 }))).toThrow(
      /validation/,
    );
    expect(() => parseEvent(asJson({ ...validDoneEvent, digest: 'md5:abc' }))).toThrow(
      /validation/,
    );
  });

  it('enforces strictly increasing cursors and exact epochs', () => {
    expect(isCursorAfter(1, 2)).toBe(true);
    expect(isCursorAfter(2, 2)).toBe(false);
    expect(isCursorAfter(3, 2)).toBe(false);
    expect(isCurrentEpoch(7, 7)).toBe(true);
    expect(isCurrentEpoch(6, 7)).toBe(false);
  });

  it('handles Unicode payloads without loss', () => {
    const unicode = { ...validSubmitRequest, prompt: 'héllo 🌍 — ünïcode' };
    const parsed = parseRequest(asJson(unicode));
    expect(parsed).toMatchObject({ prompt: 'héllo 🌍 — ünïcode' });
  });

  it('imports no filesystem, exec, or network modules', () => {
    const files = ['limits.ts', 'envelope.ts', 'validation.ts', 'fixtures.ts', 'index.ts'];
    for (const file of files) {
      const source = readFileSync(
        new URL(`../shared/runner-protocol/src/${file}`, import.meta.url),
        'utf8',
      );
      expect(source, file).not.toMatch(/node:(fs|child_process|net|http|https|dgram)/);
      expect(source, file).not.toMatch(/from\s+['"]fs['"]/);
    }
  });
});
