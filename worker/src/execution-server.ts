import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { WorkerConfig } from './config.js';
import { CommandJournal } from './command-journal.js';
import { WorkerArtifactStager } from './artifact-transfer.js';
import { FakePiProcess, type PiProcess } from './pi-process.js';

export interface ExecutionServerConfig extends WorkerConfig {
  readonly certFile?: string;
  readonly keyFile?: string;
  readonly allowedClientFingerprints: readonly string[];
  readonly journalDir: string;
  readonly artifactDir?: string;
}

function peerFingerprint(req: IncomingMessage): string | null {
  const socket = req.socket as {
    getPeerCertificate?: () => { fingerprint256?: string } | undefined;
  };
  const cert = socket.getPeerCertificate?.();
  if (!cert?.fingerprint256) return null;
  return cert.fingerprint256.replace(/:/g, '').toLowerCase();
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Worker execution server (task 03.5). HTTPS with client-cert
 * fingerprint allowlist when TLS material is configured; plain
 * HTTP only for local tests with no material. Dispatch journals
 * before any effect, runs the (fake) Pi process, and spools
 * events for the relay to fetch. No bridge/API access exists
 * in this process.
 */
export function createExecutionServer(
  config: ExecutionServerConfig,
  pi: PiProcess = new FakePiProcess(),
): Server {
  const journal = new CommandJournal(config.journalDir);
  const artifacts = new WorkerArtifactStager(config.artifactDir ?? '/var/lib/argus/artifacts');
  const spool = new Map<string, unknown[]>();
  pi.onEvent((event) => {
    const list = spool.get(event.runId) ?? [];
    list.push(event);
    spool.set(event.runId, list);
  });

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (config.allowedClientFingerprints.length > 0) {
      const fingerprint = peerFingerprint(req);
      if (!fingerprint || !config.allowedClientFingerprints.includes(fingerprint)) {
        sendJson(res, 401, { error: 'client identity not allowed' });
        return;
      }
    }
    const path = req.url?.split('?')[0] ?? '/';
    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, { ok: true, workerId: config.workerId });
      return;
    }
    if (req.method === 'POST' && path === '/heartbeat') {
      sendJson(res, 200, { ok: true, workerId: config.workerId });
      return;
    }
    if (req.method === 'POST' && path === '/commands') {
      let body: { id?: string; runId?: string; op?: string };
      try {
        body = JSON.parse(await readBody(req)) as typeof body;
      } catch {
        sendJson(res, 400, { error: 'invalid JSON' });
        return;
      }
      if (!body.id || !body.runId || !body.op) {
        sendJson(res, 400, { error: 'id, runId, and op are required' });
        return;
      }
      journal.recordBeforeEffect(body.id, body.op);
      pi.start(body.runId);
      journal.markDone(body.id);
      sendJson(res, 200, { accepted: true, runId: body.runId });
      return;
    }
    if (req.method === 'POST' && path === '/artifacts/chunk') {
      let body: {
        transferId?: string;
        runId?: string;
        epoch?: number;
        commandId?: string;
        dataBase64?: string;
      };
      try {
        body = JSON.parse(await readBody(req)) as typeof body;
      } catch {
        sendJson(res, 400, { error: 'invalid JSON' });
        return;
      }
      if (
        !body.transferId ||
        !body.runId ||
        body.epoch === undefined ||
        !body.commandId ||
        !body.dataBase64
      ) {
        sendJson(res, 400, { error: 'artifact chunk fields are required' });
        return;
      }
      try {
        artifacts.writeChunk(
          {
            transferId: body.transferId,
            runId: body.runId,
            epoch: body.epoch,
            commandId: body.commandId,
          },
          Buffer.from(body.dataBase64, 'base64'),
        );
        sendJson(res, 200, { ok: true });
      } catch (error) {
        sendJson(res, 409, { error: error instanceof Error ? error.message : 'artifact rejected' });
      }
      return;
    }
    if (req.method === 'GET' && path === '/events') {
      const runId = new URL(req.url ?? '/', 'http://localhost').searchParams.get('runId');
      if (!runId) {
        sendJson(res, 400, { error: 'runId is required' });
        return;
      }
      const events = spool.get(runId) ?? [];
      spool.set(runId, []);
      sendJson(res, 200, { runId, events });
      return;
    }
    sendJson(res, 404, { error: 'no route' });
  };

  if (config.certFile && config.keyFile) {
    return createHttpsServer(
      {
        key: readFileSync(config.keyFile),
        cert: readFileSync(config.certFile),
        requestCert: true,
        rejectUnauthorized: false,
      },
      (req, res) => {
        void handler(req, res);
      },
    );
  }
  return createServer((req, res) => {
    void handler(req, res);
  });
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
