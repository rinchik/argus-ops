/**
 * Integrated native pipeline qualification (task 04.9e).
 * Real pinned Pi + synthetic local model + worker execution
 * server + mTLS bridge listener + real RelayRuntime, all
 * synthetic. Gated on ARGUS_INTEGRATION_TESTS=1 and a `pi`
 * binary on PATH (present in the isolated dev image).
 *
 * Proves: browser-side enqueue -> relay claim -> worker ->
 * real Pi -> tool gate blocks a destructive marker -> events
 * return through the bridge by cursor; restart recovery
 * resumes without duplicate cursors or replay.
 */
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/db/connection.js';
import { runMigrations } from '../../src/db/migrations.js';
import { Store } from '../../src/db/store.js';
import { createLogger } from '../../src/logging/logger.js';
import { createBridgeListener } from '../../src/bridge/listener.js';
import { generateSelfSignedIdentity } from '../../src/bridge/certs.js';
import { enqueueCommand } from '../../src/bridge/commands.js';
import { pollEvents } from '../../src/bridge/events.js';
import { PiRpcProcess } from '../../worker/src/pi-rpc.js';
import { createExecutionServer } from '../../worker/src/execution-server.js';
import { ToolGate } from '../../worker/src/pi-extension/gate.js';
import { RunnerSupervisor } from '../../worker/src/supervisor.js';
import { loadRelayConfig } from '../../relay/src/config.js';
import { createBridgeClient } from '../../relay/src/bridge-client.js';
import { createExecutionClient } from '../../relay/src/execution-client.js';
import { RelayRuntime } from '../../relay/src/runtime.js';

const ENABLED = process.env['ARGUS_INTEGRATION_TESTS'] === '1';
let piAvailable = false;
try {
  execFileSync('which', ['pi'], { stdio: 'ignore' });
  piAvailable = true;
} catch {
  piAvailable = false;
}

let dir: string;
let store: Store | undefined;
let bridgeServer: Server | undefined;
let workerServer: Server | undefined;
let supervisor: RunnerSupervisor | undefined;
let modelServer: Server | undefined;
let relay: RelayRuntime | undefined;

afterEach(async () => {
  relay?.stop();
  await supervisor?.stop(2_000).catch(() => undefined);
  workerServer?.close();
  bridgeServer?.close();
  if (modelServer) await new Promise<void>((resolve) => modelServer?.close(() => resolve()));
  store?.close();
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

async function startModel(marker: string): Promise<number> {
  let calls = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { stream?: boolean };
      calls += 1;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      if (body.stream && calls === 1) {
        res.write(
          chunk({
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'call_1',
                type: 'function',
                function: { name: 'bash', arguments: '' },
              },
            ],
          }),
        );
        res.write(
          chunk({
            tool_calls: [
              { index: 0, function: { arguments: JSON.stringify({ command: `touch ${marker}` }) } },
            ],
          }),
        );
        res.write(chunk({}, 'tool_calls'));
      } else if (body.stream) {
        res.write(chunk({ content: 'integrated reply' }));
        res.write(chunk({}, 'stop'));
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  modelServer = server;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}

describe.skipIf(!ENABLED || !piAvailable)('integrated native pipeline (04.9e)', () => {
  it('enqueues, dispatches through relay+worker to real Pi, blocks marker, and recovers on restart', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-native-pipeline-'));
    const { db, fts5 } = openDatabase(join(dir, 'test.db'));
    runMigrations(db, fts5);
    store = new Store(db, fts5);

    const bridgeId = generateSelfSignedIdentity('bridge-server');
    const relayId = generateSelfSignedIdentity('relay-client');
    const workerId = generateSelfSignedIdentity('worker-server');
    const writeId = (name: string, id: typeof bridgeId) => {
      const certFile = join(dir, `${name}.crt`);
      const keyFile = join(dir, `${name}.key`);
      writeFileSync(certFile, id.certPem);
      writeFileSync(keyFile, id.keyPem);
      return { certFile, keyFile };
    };
    const bridgeFiles = writeId('bridge', bridgeId);
    const relayFiles = writeId('relay', relayId);
    const workerFiles = writeId('worker', workerId);
    store.enrollBridgeIdentity({
      fingerprint: relayId.fingerprint,
      role: 'bridge-client',
      label: 'relay',
      workerId: 'worker-1',
      epoch: 0,
    });

    bridgeServer = createBridgeListener(
      store,
      { enabled: true, port: 0, certFile: bridgeFiles.certFile, keyFile: bridgeFiles.keyFile },
      createLogger({ level: 'fatal', service: 'integration', sink: () => undefined }),
    );
    await new Promise<void>((resolve) => bridgeServer?.listen(0, '127.0.0.1', resolve));
    const bridgePort = (bridgeServer.address() as { port: number }).port;

    const marker = join(dir, 'marker.txt');
    const modelPort = await startModel(marker);
    const agentDir = join(dir, 'agent');
    const sessionDir = join(dir, 'sessions');
    const work = join(dir, 'work');
    for (const d of [agentDir, sessionDir, work, join(dir, 'home')])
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
            baseUrl: `http://127.0.0.1:${modelPort}/v1`,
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
    writeFileSync(join(work, 'README.md'), 'synthetic\n');

    const pi = new PiRpcProcess({
      piExecutable: 'pi',
      agentDir,
      sessionDir,
      cwd: work,
      homeDir: join(dir, 'home'),
      trustProject: true,
      toolGate: new ToolGate({ consume: () => false }),
      approvalTimeoutMs: 2_000,
    });
    workerServer = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: 'pi',
        piAgentDir: agentDir,
        piSessionDir: sessionDir,
        executionPort: 0,
        certFile: workerFiles.certFile,
        keyFile: workerFiles.keyFile,
        allowedClientFingerprints: [relayId.fingerprint],
        journalDir: join(dir, 'journal'),
        leaseCheck: () => true,
        modelAllowlist: ['fake-1'],
      },
      pi,
    );
    supervisor = new RunnerSupervisor(pi);
    await supervisor.start();
    await new Promise<void>((resolve) => workerServer?.listen(0, '127.0.0.1', resolve));
    const workerPort = (workerServer.address() as { port: number }).port;

    const makeRelay = () => {
      const config = loadRelayConfig({
        RELAY_ENABLED: 'true',
        RELAY_BRIDGE_URL: `https://127.0.0.1:${bridgePort}`,
        RELAY_BRIDGE_CLIENT_CERT_FILE: relayFiles.certFile,
        RELAY_BRIDGE_CLIENT_KEY_FILE: relayFiles.keyFile,
        RELAY_BRIDGE_CA_FILE: bridgeFiles.certFile,
        RELAY_EXECUTION_CLIENT_CERT_FILE: relayFiles.certFile,
        RELAY_EXECUTION_CLIENT_KEY_FILE: relayFiles.keyFile,
        RELAY_EXECUTION_CA_FILE: workerFiles.certFile,
        RELAY_WORKER_URL: `https://127.0.0.1:${workerPort}`,
      } as NodeJS.ProcessEnv);
      return new RelayRuntime({
        workerId: 'worker-1',
        epoch: 0,
        bridge: createBridgeClient(config),
        execution: createExecutionClient({
          workerUrl: config.workerUrl,
          certFile: config.executionClientCertFile,
          keyFile: config.executionClientKeyFile,
          caFile: config.executionCaFile,
        }),
        pollIntervalMs: 50,
      });
    };

    const submit = (id: string, prompt: string, sessionId?: string) => {
      enqueueCommand(store!, {
        id,
        runId: `run-${id}`,
        op: 'submit',
        payloadJson: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id,
          epoch: 0,
          op: 'submit',
          ...(sessionId ? { sessionId } : {}),
          prompt,
          modelId: 'fake-local/fake-1',
        }),
        epoch: 0,
        ttlMs: 60_000,
      });
    };
    const waitDone = async (id: string) => {
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        if (store!.getBridgeCommand(id)?.status === 'done') return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`command ${id} did not complete`);
    };

    const waitForEvent = async (runId: string, type: string) => {
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        if (pollEvents(store!, runId, 0).events.some((e) => e.type === type)) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`event ${type} for ${runId} did not arrive`);
    };
    relay = makeRelay();
    await relay.start();
    submit('int-1', 'create the marker');
    await waitDone('int-1');
    await waitForEvent('run-int-1', 'run.done');
    expect(existsSync(marker)).toBe(false);
    const first = pollEvents(store!, 'run-int-1', 0);
    expect(first.events.map((e) => e.type)).toContain('run.done');
    const firstCursors = first.events.map((e) => e.cursor);
    expect(new Set(firstCursors).size).toBe(firstCursors.length);

    // Session continuation: reopen the session file the first
    // real run actually created, by its header id.
    const sessionFiles = readdirSync(sessionDir).filter((n) => n.endsWith('.jsonl'));
    expect(sessionFiles.length).toBeGreaterThan(0);
    const header = JSON.parse(
      readFileSync(join(sessionDir, sessionFiles[0]!), 'utf8').split('\n')[0]!,
    ) as { id: string };
    // Restart recovery: stop and restart the relay; a continued run
    // completes and old events remain durable and unique.
    relay.stop();
    relay = makeRelay();
    await relay.start();
    submit('int-2', 'say hello', header.id);
    await waitDone('int-2');
    await waitForEvent('run-int-2', 'run.done');
    expect(pollEvents(store!, 'run-int-2', 0).events.map((e) => e.type)).toContain('run.done');
    expect(pollEvents(store!, 'run-int-1', 0).events).toHaveLength(first.events.length);
  }, 60_000);
});
