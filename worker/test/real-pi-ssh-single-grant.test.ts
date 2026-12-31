import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PiRpcProcess } from '../src/pi-rpc.js';
import { ToolGate } from '../src/pi-extension/gate.js';
import { GrantStore } from '../src/grant-store.js';
import { createSshProbeHandler } from '../src/ssh/execution.js';
import type { SshProbe } from '../src/ssh/probe.js';
import type { SshTarget } from '../src/ssh/config.js';

const PI_AVAILABLE = (() => {
  try {
    execFileSync('which', ['pi'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

let dir: string;
let proc: PiRpcProcess | undefined;
let modelServer: Server | undefined;

afterEach(async () => {
  proc?.stop();
  if (modelServer) await new Promise<void>((resolve) => modelServer?.close(() => resolve()));
  modelServer = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function chunk(delta: unknown, finishReason: string | null = null): string {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-synthetic',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'fake-1',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`;
}

const SSH_ARGS = {
  alias: 'dell',
  probe: 'command',
  command: 'touch /synthetic/approved-marker',
} as const;

/** Fake model: first streaming call requests the mutating SSH
 *  command; every later call replies text. */
async function startFakeModel(): Promise<number> {
  let calls = 0;
  modelServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { stream?: boolean };
      calls += 1;
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        if (calls === 1) {
          res.write(
            chunk({
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: 'call_ssh_1',
                  type: 'function',
                  function: { name: 'ssh-diagnostic', arguments: '' },
                },
              ],
            }),
          );
          res.write(
            chunk({
              tool_calls: [{ index: 0, function: { arguments: JSON.stringify(SSH_ARGS) } }],
            }),
          );
          res.write(chunk({}, 'tool_calls'));
        } else {
          res.write(chunk({ content: 'ssh done' }));
          res.write(chunk({}, 'stop'));
        }
        res.write('data: [DONE]\n\n');
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-synthetic',
            object: 'chat.completion',
            model: 'fake-1',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'synthetic reply' },
                finish_reason: 'stop',
              },
            ],
          }),
        );
      }
      res.end();
    });
  });
  await new Promise<void>((resolve) => {
    if (!modelServer) return resolve();
    modelServer.listen(0, '127.0.0.1', resolve);
  });
  return (modelServer!.address() as { port: number }).port;
}

describe.skipIf(!PI_AVAILABLE)('real Pi SSH single approval (R.21-R.24)', () => {
  it('one approved ssh-diagnostic action executes exactly once', async () => {
    const port = await startFakeModel();
    dir = mkdtempSync(join(tmpdir(), 'argus-real-pi-ssh-'));
    const agentDir = join(dir, 'agent');
    const sessionDir = join(dir, 'sessions');
    const cwd = join(dir, 'work');
    const creds = join(dir, 'creds');
    for (const d of [agentDir, sessionDir, cwd, join(dir, 'home'), creds])
      mkdirSync(d, { recursive: true });
    writeFileSync(
      join(agentDir, 'settings.json'),
      JSON.stringify({ defaultProvider: 'fake-local', defaultModel: 'fake-1' }),
    );
    writeFileSync(
      join(agentDir, 'models.json'),
      JSON.stringify({
        providers: {
          'fake-local': {
            baseUrl: `http://127.0.0.1:${port}/v1`,
            api: 'openai-completions',
            apiKey: 'synthetic-test-key',
            models: [
              {
                id: 'fake-1',
                contextWindow: 128000,
                maxTokens: 4096,
                input: ['text'],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              },
            ],
          },
        },
      }),
    );
    writeFileSync(join(creds, 'id'), 'k');
    writeFileSync(join(creds, 'kh'), 'kh');
    chmodSync(join(creds, 'id'), 0o400);
    chmodSync(join(creds, 'kh'), 0o400);
    const targetsFile = join(dir, 'targets.json');
    writeFileSync(
      targetsFile,
      JSON.stringify({
        targets: [
          {
            alias: 'dell',
            host: 'dell',
            address: '192.0.2.10',
            port: 22,
            username: 'dell',
            identityRef: 'id',
            knownHostsRef: 'kh',
          },
        ],
      }),
    );

    const executions: { target: SshTarget; probe: SshProbe }[] = [];
    const grants = new GrantStore();
    proc = new PiRpcProcess({
      piExecutable: 'pi',
      agentDir,
      sessionDir,
      cwd,
      homeDir: join(dir, 'home'),
      trustProject: true,
      toolGate: new ToolGate(grants),
      approvalTimeoutMs: 15_000,
      sshProbe: createSshProbeHandler({
        targetsFile,
        credentialRoot: creds,
        runner: async (target, probe) => {
          executions.push({ target, probe });
          return 'synthetic-remote-output';
        },
      }),
    });
    const eventTypes: string[] = [];
    proc.onEvent((event) => eventTypes.push((event as unknown as { type: string }).type));
    await proc.ensureReady(15_000);

    proc.submitTurn({ runId: 'run-ssh-1', prompt: 'run the marker command on dell', epoch: 1 });

    // Wait for the single approval request, then grant exactly once.
    const deadline = Date.now() + 15_000;
    while (!eventTypes.includes('run.approval_requested') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(eventTypes).toContain('run.approval_requested');
    grants.add({
      runId: 'run-ssh-1',
      tool: 'ssh-diagnostic',
      args: { ...SSH_ARGS },
      epoch: 1,
      expiresAt: Date.now() + 60_000,
    });

    const doneDeadline = Date.now() + 15_000;
    while (!eventTypes.includes('run.done') && Date.now() < doneDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(eventTypes).toContain('run.done');
    // The regression: a second approval request for the same action.
    expect(eventTypes.filter((t) => t === 'run.approval_requested')).toHaveLength(1);
    // And the effect ran exactly once, against the exact alias.
    expect(executions).toHaveLength(1);
    expect(executions[0]?.target.alias).toBe('dell');
    expect(executions[0]?.probe).toEqual({ kind: 'command', command: SSH_ARGS.command });
  }, 60_000);
});
