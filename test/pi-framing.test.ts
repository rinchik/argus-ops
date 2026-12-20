import { describe, expect, it } from 'vitest';
import { encodeRecord, JsonlFramer } from '../src/pi/framing.js';

describe('JsonlFramer', () => {
  it('splits complete records on LF', () => {
    const framer = new JsonlFramer();
    const out = framer.push('{"a":1}\n{"b":2}\n');
    expect(out).toEqual([
      { kind: 'record', value: { a: 1 } },
      { kind: 'record', value: { b: 2 } },
    ]);
  });

  it('buffers partial records until the LF arrives', () => {
    const framer = new JsonlFramer();
    expect(framer.push('{"a":')).toEqual([]);
    expect(framer.push('1}\n')).toEqual([{ kind: 'record', value: { a: 1 } }]);
    expect(framer.pendingBytes()).toBe(0);
  });

  it('handles records split across many chunks', () => {
    const framer = new JsonlFramer();
    const record = encodeRecord({ type: 'message_update', delta: 'x'.repeat(100) });
    const out = [];
    for (const char of record) out.push(...framer.push(char));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'record' });
  });

  it('strips an optional preceding CR (CRLF tolerance)', () => {
    const framer = new JsonlFramer();
    const out = framer.push('{"a":1}\r\n');
    expect(out).toEqual([{ kind: 'record', value: { a: 1 } }]);
  });

  it('does NOT split on Unicode line/paragraph separators inside strings', () => {
    // readline would incorrectly split here; the RPC docs forbid it.
    const payload = JSON.stringify({ delta: 'line\u2028break\u2029test' });
    const framer = new JsonlFramer();
    const out = framer.push(payload + '\n');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'record', value: { delta: 'line\u2028break\u2029test' } });
  });

  it('reports malformed lines as parse errors without crashing the stream', () => {
    const framer = new JsonlFramer();
    const out = framer.push('not json\n{"ok":true}\n');
    expect(out[0]).toMatchObject({ kind: 'parse_error' });
    expect(out[1]).toMatchObject({ kind: 'record', value: { ok: true } });
  });

  it('ignores empty lines', () => {
    const framer = new JsonlFramer();
    expect(framer.push('\n\n')).toEqual([]);
  });

  it('discards an unbounded buffer with a parse error', () => {
    const framer = new JsonlFramer();
    const out = framer.push('x'.repeat(33 * 1024 * 1024) + '\n');
    expect(out[0]).toMatchObject({ kind: 'parse_error' });
    expect(framer.pendingBytes()).toBe(0);
  });
});

describe('encodeRecord', () => {
  it('terminates with exactly one LF', () => {
    const line = encodeRecord({ id: 'x', type: 'get_state' });
    expect(line.endsWith('\n')).toBe(true);
    expect(line.endsWith('\n\n')).toBe(false);
  });
});
