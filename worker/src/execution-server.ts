import { createServer, type Server } from 'node:http';
import { parseRequest, type RunnerRequest } from '@argus/runner-protocol';
import type { WorkerConfig } from './config.js';

/**
 * Worker execution server (task 03.2 scaffold). Parses protocol
 * requests and answers only `register` (accepted, fake). Every
 * other operation returns 501 until its handler lands in a later
 * card — no unimplemented handler is enabled. Creating the
 * server does not listen; callers decide when to bind.
 */
export function createExecutionServer(config: WorkerConfig): Server {
  return createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      let request: RunnerRequest;
      try {
        request = parseRequest(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid protocol envelope' }));
        return;
      }
      if (request.op === 'register') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            protocolVersion: 1,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: 'register',
            accepted: true,
            workerId: config.workerId,
          }),
        );
        return;
      }
      res.writeHead(501, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: `operation not implemented: ${request.op}` }));
    });
  });
}
