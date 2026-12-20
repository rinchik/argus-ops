import { describe, expect, it } from 'vitest';
import { redactText, redactValue } from '../src/logging/redact.js';

describe('redactText', () => {
  it('masks discord-shaped tokens', () => {
    const token = 'MTk4NzI0NzQ3OTY4MzgxNDQw.XyZ12AbcDef.9n0QR5Tn8LsM3xV7zBcDeFgHiJk';
    const out = redactText(`token=${token}`);
    expect(out).not.toContain(token);
    expect(out).toContain('***redacted');
  });

  it('masks bearer tokens', () => {
    expect(redactText('Authorization: Bearer abc.def.ghi-secret-value')).toContain(
      '***redacted:bearer***',
    );
  });

  it('masks secret assignments but keeps the key name', () => {
    const out = redactText('api_key=supersecretvalue123');
    expect(out).toContain('api_key');
    expect(out).not.toContain('supersecretvalue123');
  });

  it('masks password values in json-like text', () => {
    const out = redactText('{"password": "hunter2hunter2"}');
    expect(out).toContain('password');
    expect(out).not.toContain('hunter2hunter2');
  });

  it('masks aws access keys and sk- keys', () => {
    expect(redactText('AKIAIOSFODNN7EXAMPLE')).toBe('***redacted:aws-key***');
    expect(redactText('sk-abcdefghijklmnopqrstuvwx')).toBe('***redacted:sk-key***');
  });

  it('masks url credentials', () => {
    const out = redactText('postgres://user:passw0rd@db.internal:5432/app');
    expect(out).not.toContain('passw0rd');
  });

  it('leaves ordinary text untouched', () => {
    expect(redactText('checking disk usage on /dev/sda1')).toBe('checking disk usage on /dev/sda1');
  });

  it('is idempotent and does not mutate global regex state across calls', () => {
    const input = 'api_key=abc123456789 and api_key=def987654321';
    const first = redactText(input);
    const second = redactText(input);
    expect(first).toBe(second);
    expect(first).not.toContain('abc123456789');
    expect(second).not.toContain('def987654321');
  });
});

describe('redactValue', () => {
  it('redacts nested strings and masks suspicious keys entirely', () => {
    const out = redactValue({
      command: 'curl -H "Authorization: Bearer topsecrettokenvalue" http://x',
      headers: { token: 'literal-token-value' },
      count: 3,
    });
    expect(JSON.stringify(out)).not.toContain('topsecrettokenvalue');
    expect(JSON.stringify(out)).not.toContain('literal-token-value');
    expect(out.count).toBe(3);
  });

  it('handles arrays and nulls', () => {
    expect(redactValue(['api_key=zzzzzzzzzz', null, 5])).toEqual([
      'api_key=***redacted***',
      null,
      5,
    ]);
  });
});
