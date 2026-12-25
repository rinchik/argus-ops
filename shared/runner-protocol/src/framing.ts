/**
 * Strict JSONL framing for the Pi RPC protocol.

Shared by the control plane and the worker (task 04.1).
 *
 * Per the Pi RPC docs: records are one JSON object per line terminated by LF.
 * Records must be split ONLY on LF — Node's readline also splits on U+2028 /
 * U+2029, which are valid inside JSON strings, so we cannot use it. An
 * optional preceding CR is stripped (CRLF tolerance). Malformed lines are
 * surfaced as parse errors instead of crashing the stream.
 */

export type FramerOutput =
  | { readonly kind: 'record'; readonly value: unknown }
  | { readonly kind: 'parse_error'; readonly error: string; readonly line: string };

const MAX_BUFFER_BYTES = 32 * 1024 * 1024; // guard against unbounded garbage accumulation

export class JsonlFramer {
  private buffer = '';

  /** Feed a stdout/stdin chunk; returns zero or more complete records. */
  push(chunk: string): FramerOutput[] {
    this.buffer += chunk;
    if (this.buffer.length > MAX_BUFFER_BYTES) {
      // Something is very wrong; drop the buffer and report it once.
      const discarded = this.buffer.length;
      this.buffer = '';
      return [
        {
          kind: 'parse_error',
          error: `buffer exceeded ${MAX_BUFFER_BYTES} bytes; discarded ${discarded}`,
          line: '',
        },
      ];
    }
    const outputs: FramerOutput[] = [];
    let newlineIndex = this.buffer.indexOf('\n');
    while (newlineIndex !== -1) {
      let line = this.buffer.slice(0, newlineIndex);
      this.buffer = this.buffer.slice(newlineIndex + 1);
      if (line.endsWith('\r')) {
        line = line.slice(0, -1);
      }
      if (line.length > 0) {
        outputs.push(parseLine(line));
      }
      newlineIndex = this.buffer.indexOf('\n');
    }
    return outputs;
  }

  /** Bytes buffered but not yet terminated by LF. */
  pendingBytes(): number {
    return this.buffer.length;
  }
}

function parseLine(line: string): FramerOutput {
  try {
    return { kind: 'record', value: JSON.parse(line) };
  } catch (err) {
    return { kind: 'parse_error', error: err instanceof Error ? err.message : String(err), line };
  }
}

/** Serialize a value as one JSONL record (used when writing to Pi's stdin). */
export function encodeRecord(value: unknown): string {
  return JSON.stringify(value) + '\n';
}
