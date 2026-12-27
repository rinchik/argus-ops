import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from '../../db/store.js';
import { enqueueCommand } from '../../bridge/commands.js';

/**
 * SSH read-only diagnostics (09.0b). A request creates a
 * durable, run-scoped approval bound to the exact
 * alias/probe/lines digest at the current ownership
 * epoch. Only an approval decision enqueues the typed
 * worker ssh_probe command; the result is read back
 * from the bridge command ack. No arbitrary commands.
 */
export interface SshDiagnosticsOptions {
  readonly store: Store;
  readonly enabled: boolean;
  readonly currentEpoch: () => number;
}

const requestSchema = z
  .object({
    alias: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
    probe: z.enum(['health', 'log-tail', 'command']),
    lines: z.number().int().min(1).max(200).optional(),
    command: z.string().min(1).max(500).optional(),
  })
  .strict()
  .refine((v) => v.probe !== 'command' || typeof v.command === 'string', {
    message: 'command is required for probe=command',
  });

export function sshProbeDigest(input: {
  alias: string;
  probe: string;
  lines?: number;
  command?: string;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        alias: input.alias,
        probe: input.probe,
        lines: input.lines ?? null,
        command: input.command ?? null,
      }),
      'utf8',
    )
    .digest('hex');
}

export function dispatchApprovedSshProbe(
  store: Store,
  row: { id: string; run_id: string | null; epoch: number | null; details: string | null },
  dispatchGuard?: () => boolean,
): void {
  if (!row.run_id || row.epoch === null || !row.details) return;
  // Re-verify live ownership at the execution point (09.1a3):
  // a stale epoch or a released/no-longer-owned profile, or an
  // active Pi run, must never dispatch an approved probe.
  if (store.getProfileOwnership().epoch !== row.epoch) return;
  if (dispatchGuard && !dispatchGuard()) return;
  let parsed: { ssh?: { alias?: unknown; probe?: unknown; lines?: unknown; command?: unknown } };
  try {
    parsed = JSON.parse(row.details) as typeof parsed;
  } catch {
    return;
  }
  const ssh = parsed.ssh;
  if (
    !ssh ||
    typeof ssh.alias !== 'string' ||
    (ssh.probe !== 'health' && ssh.probe !== 'log-tail' && ssh.probe !== 'command')
  ) {
    return;
  }
  if (ssh.probe === 'command' && typeof ssh.command !== 'string') return;
  const commandId = randomUUID();
  enqueueCommand(store, {
    id: commandId,
    runId: row.run_id,
    op: 'ssh_probe',
    payloadJson: JSON.stringify({
      protocolVersion: 1,
      kind: 'request',
      id: commandId,
      epoch: row.epoch,
      op: 'ssh_probe',
      alias: ssh.alias,
      probe: ssh.probe,
      ...(typeof ssh.lines === 'number' ? { lines: ssh.lines } : {}),
      ...(typeof ssh.command === 'string' ? { command: ssh.command } : {}),
    }),
    epoch: row.epoch,
    ttlMs: 120_000,
  });
}

export function registerSshDiagnosticsRoutes(
  app: FastifyInstance,
  options: SshDiagnosticsOptions,
): void {
  app.post('/v1/ssh/diagnostics', (req, reply) => {
    if (!options.enabled) {
      return reply
        .code(503)
        .send({ error: { code: 'ssh_disabled', message: 'SSH diagnostics are not enabled' } });
    }
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: 'invalid_body',
          message: 'alias and probe (health|log-tail|command) are required',
        },
      });
    }
    const runId = `ssh-${randomUUID()}`;
    const row = options.store.createApprovalWithGrant({
      taskId: null,
      action: 'ssh-diagnostic',
      details: JSON.stringify({ ssh: parsed.data }),
      actionDigest: sshProbeDigest(parsed.data),
      epoch: options.currentEpoch(),
      runId,
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
    return reply.code(202).send({ approvalId: row.id, runId, status: 'pending' });
  });

  app.get('/v1/ssh/diagnostics/:runId', (req, reply) => {
    const { runId } = req.params as { runId: string };
    const approvals = options.store.listApprovalsForRun(runId);
    const approval = approvals[0];
    if (!approval) {
      return reply
        .code(404)
        .send({ error: { code: 'not_found', message: 'diagnostic run not found' } });
    }
    const responseBody = options.store.getBridgeCommandResponse(runId);
    let output: string | null = null;
    if (responseBody) {
      try {
        output = (JSON.parse(responseBody) as { output?: string }).output ?? null;
      } catch {
        output = null;
      }
    }
    return {
      runId,
      approvalId: approval.id,
      status: approval.status,
      output,
    };
  });
}
