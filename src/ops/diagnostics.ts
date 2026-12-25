import { readFileSync } from 'node:fs';

/**
 * Read-only infrastructure diagnostics (task 07.5).
 * HTTP probes and log tails are read-only by construction:
 * no shell, no writes, no secret material. Results are
 * returned as evidence the operator can cite; maintenance
 * is a separate, exact-approval path.
 */
export interface DiagnosticsOptions {
  readonly logRoot: string;
  readonly maxLogBytes?: number;
}

export class Diagnostics {
  constructor(private readonly options: DiagnosticsOptions) {}

  async httpProbe(
    url: string,
    timeoutMs = 3000,
  ): Promise<{ ok: boolean; status: number | null; ms: number }> {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol))
      throw new Error('only http(s) probes are supported');
    const started = Date.now();
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      return { ok: response.ok, status: response.status, ms: Date.now() - started };
    } catch {
      return { ok: false, status: null, ms: Date.now() - started };
    }
  }

  logTail(name: string): { name: string; lines: readonly string[] } {
    const safe = name.replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safe || safe.includes('..')) throw new Error('invalid log name');
    const path = `${this.options.logRoot}/${safe}`;
    const content = readFileSync(path, 'utf8');
    const bounded = content.slice(-(this.options.maxLogBytes ?? 16_384));
    return { name: safe, lines: bounded.split('\n').slice(-50) };
  }
}
