/**
 * Argus blocking tool gate extension (task 04.9b1).
 *
 * Loaded explicitly with `pi --extension <this file>` by
 * PiRpcProcess only. The `tool_call` hook fires before a tool
 * executes and can block it, so the worker's gate decision
 * happens before any effect — unlike observing
 * `tool_execution_start`, which is already too late.
 *
 * The extension is deliberately self-contained (no imports):
 * Pi loads it in its own process. It consults the worker's
 * loopback-only gate server synchronously and fails closed
 * (block) whenever the gate is unreachable, malformed, or
 * denies the call. Nested calls go through the same hook.
 *
 * Env (set only by PiRpcProcess for the child):
 *   ARGUS_TOOL_GATE_URL   http://127.0.0.1:<port>/gate
 *   ARGUS_TOOL_GATE_TOKEN bearer token for the gate server
 */
export default function argusToolGate(pi: {
  on(event: string, handler: (event: unknown) => Promise<unknown>): void;
}): void {
  pi.on('tool_call', async (event) => {
    const call = event as {
      toolCallId?: unknown;
      toolName?: unknown;
      input?: unknown;
    };
    const url = process.env['ARGUS_TOOL_GATE_URL'];
    const token = process.env['ARGUS_TOOL_GATE_TOKEN'];
    if (
      !url ||
      !token ||
      typeof call.toolCallId !== 'string' ||
      typeof call.toolName !== 'string'
    ) {
      return { block: true, reason: 'tool gate unavailable' };
    }
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          input: call.input ?? {},
        }),
        signal: AbortSignal.timeout(130_000),
      });
      if (!response.ok) return { block: true, reason: 'tool gate denied' };
      const decision = (await response.json()) as { allow?: unknown; reason?: unknown };
      if (decision.allow === true) return undefined;
      // Give the model an actionable reason, not an opaque
      // code: approval-required calls say so, and credential
      // denials name the class of block without leaking paths.
      const reason = typeof decision.reason === 'string' ? decision.reason : 'tool gate denied';
      if (reason === 'repeated-denial') {
        return {
          block: true,
          reason:
            'This exact call was already denied twice in this turn. Do not retry it; use a reviewed read-only form or report the approval need.',
        };
      }
      if (reason === 'grant-invalid') {
        return {
          block: true,
          reason:
            'This command requires operator approval and was not approved. Do not retry the same command; use a reviewed read-only form or report the approval need.',
        };
      }
      if (reason === 'credential-path') {
        return {
          block: true,
          reason:
            'Blocked: this command references a credential file, out-of-scope path, or secret. Do not probe for credentials; use the reviewed skill/script, which reads its own configuration privately.',
        };
      }
      return { block: true, reason };
    } catch {
      return { block: true, reason: 'tool gate unavailable' };
    }
  });
}
