/**
 * Argus SSH extension (09.0c2): exposes ONE read-only tool,
 * `ssh-diagnostic`, restricted to allowlisted health/log-tail
 * probes against declared targets. The tool never builds a
 * command: the worker's loopback gate server re-validates
 * alias, probe and line bounds, then executes through the
 * hardened OpenSSH config. Arbitrary remote commands are
 * not exposed here; they require exact-action approval.
 *
 * Self-contained (no imports), like the tool-gate extension:
 * Pi loads it in its own process.
 */
const GATE_URL = process.env['ARGUS_TOOL_GATE_URL'];
const GATE_TOKEN = process.env['ARGUS_TOOL_GATE_TOKEN'];

interface GateResponse {
  readonly allow: boolean;
  readonly reason?: string;
  readonly output?: string;
}

interface SshParams {
  readonly alias: string;
  readonly probe: 'health' | 'log-tail';
  readonly lines?: number;
}

export default function argusSshExtension(pi: {
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    parameters: Record<string, unknown>;
    execute(
      toolCallId: string,
      params: SshParams,
    ): Promise<{ content: { type: 'text'; text: string }[]; details: Record<string, unknown> }>;
  }): void;
}): void {
  pi.registerTool({
    name: 'ssh-diagnostic',
    label: 'SSH diagnostic',
    description:
      'Run an allowlisted read-only SSH diagnostic probe (health or log-tail) against a declared target.',
    parameters: {
      type: 'object',
      properties: {
        alias: { type: 'string', description: 'Declared target alias' },
        probe: { type: 'string', enum: ['health', 'log-tail'] },
        lines: { type: 'number', description: 'Lines for log-tail (1-200)' },
      },
      required: ['alias', 'probe'],
    },
    async execute(_toolCallId, params) {
      if (!GATE_URL || !GATE_TOKEN) {
        return { content: [{ type: 'text', text: 'ssh diagnostic unavailable' }], details: {} };
      }
      let response: GateResponse;
      try {
        const result = await fetch(`${GATE_URL.replace(/\/gate$/, '')}/ssh`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${GATE_TOKEN}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(params),
          signal: AbortSignal.timeout(30_000),
        });
        response = (await result.json()) as GateResponse;
      } catch {
        return { content: [{ type: 'text', text: 'ssh diagnostic unavailable' }], details: {} };
      }
      if (!response.allow || typeof response.output !== 'string') {
        return {
          content: [
            { type: 'text', text: `ssh diagnostic denied: ${response.reason ?? 'unknown'}` },
          ],
          details: {},
        };
      }
      return { content: [{ type: 'text', text: response.output }], details: {} };
    },
  });
}
