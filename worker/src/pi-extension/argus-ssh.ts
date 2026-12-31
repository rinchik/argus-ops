/**
 * Argus SSH extension (09.0c2, R.23): exposes the `ssh-diagnostic`
 * tool over declared targets. `list` discovers configured
 * aliases; `health` and `log-tail` are read-only diagnostics;
 * `command` runs a remote command — read-only-classified and
 * exact-approved commands run directly, anything else waits
 * for an exact-action approval in the worker gate. The tool
 * never builds a local command: the worker gate re-validates
 * alias, probe and command, then executes through the
 * hardened OpenSSH config via the egress gateway.
 *
 * Self-contained (no imports), like the tool-gate extension:
 * Pi loads it in its own process.
 */
const GATE_URL = process.env['ARGUS_TOOL_GATE_URL'];
const GATE_TOKEN = process.env['ARGUS_TOOL_GATE_TOKEN'];

interface GateResponse {
  readonly allow: boolean;
  readonly reason?: string;
  readonly detail?: string;
  readonly output?: string;
}

interface SshParams {
  readonly alias?: string;
  readonly probe: 'health' | 'log-tail' | 'command' | 'list';
  readonly lines?: number;
  readonly command?: string;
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
      'Run SSH operations against declared targets only. Use probe=list first to discover configured aliases and their approved commands, health for uptime (or a configured health file), log-tail for a configured log file, and command for any remote command (e.g. uptime, df -h, systemctl status <unit>). Read-only commands run directly; mutating, privilege-changing or opaque shell commands wait for exact-action approval. An exact alias name (e.g. "Dell" → alias dell) is unambiguous — use it directly; only ask when the name matches no alias or matches several aliases equally (e.g. "the Dell server" without a distinguishing detail when dell and dell2026 are both configured, prefer the alias literally named in the request).',
    parameters: {
      type: 'object',
      properties: {
        alias: {
          type: 'string',
          description: 'Declared target alias (required except for probe=list)',
        },
        probe: { type: 'string', enum: ['health', 'log-tail', 'command', 'list'] },
        lines: { type: 'number', description: 'Lines for log-tail (1-200)' },
        command: { type: 'string', description: 'Remote command to run (probe=command only)' },
      },
      required: ['probe'],
    },
    async execute(toolCallId, params) {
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
          // Forward the Pi toolCallId so the worker can match a
          // grant already consumed by the pre-tool gate to this
          // one execution (one decision, one effect).
          body: JSON.stringify({ toolCallId, ...params }),
          // Approval waits can take up to the 120s gate window.
          signal: AbortSignal.timeout(130_000),
        });
        response = (await result.json()) as GateResponse;
      } catch {
        return { content: [{ type: 'text', text: 'ssh diagnostic unavailable' }], details: {} };
      }
      if (!response.allow || typeof response.output !== 'string') {
        const reason = response.reason ?? 'unknown';
        return {
          content: [
            {
              type: 'text',
              text: `ssh ${reason}${response.detail ? `: ${response.detail}` : ''}`,
            },
          ],
          details: { reason },
        };
      }
      return {
        content: [{ type: 'text', text: response.output }],
        details: {},
      };
    },
  });
}
