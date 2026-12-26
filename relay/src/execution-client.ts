import { tlsRequest } from './tls-client.js';
import { EventProjector } from './projection.js';

/**
 * Execution client (task 03.5). The relay pushes commands to
 * the worker and fetches spooled events, projecting every
 * event through the X6 safe projection before forwarding.
 */
export interface ExecutionClient {
  /** Typed runner request (task 04.9b); the worker derives the run id from the request id. */
  sendCommand(input: {
    protocolVersion: 1;
    kind: 'request';
    id: string;
    epoch: number;
    op: 'submit' | 'abort';
    sessionId?: string;
    prompt?: string;
    modelId?: string;
    runId?: string;
  }): Promise<{ status: number; body: string }>;
  fetchEvents(runId: string): Promise<unknown[]>;
  heartbeat(): Promise<{ status: number; body: string }>;
  uploadArtifactChunk(input: {
    transferId: string;
    runId: string;
    epoch: number;
    commandId: string;
    dataBase64: string;
  }): Promise<{ status: number; body: string }>;
  stop(): void;
}

export function createExecutionClient(opts: {
  workerUrl: string;
  certFile?: string;
  keyFile?: string;
  caFile?: string;
}): ExecutionClient {
  const projector = new EventProjector();
  return {
    async sendCommand(input) {
      return tlsRequest({
        url: `${opts.workerUrl}/commands`,
        method: 'POST',
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
        body: input,
      });
    },
    async fetchEvents(runId) {
      const res = await tlsRequest({
        url: `${opts.workerUrl}/events?runId=${encodeURIComponent(runId)}`,
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
      });
      if (res.status !== 200) return [];
      const parsed = JSON.parse(res.body) as { events?: ProjectedEventLike[] };
      const projected: unknown[] = [];
      for (const event of parsed.events ?? []) {
        projected.push(...projector.push(event));
      }
      return projected;
    },
    async uploadArtifactChunk(input) {
      // Base64 appears only inside the mTLS request body to the
      // worker, never in bridge events (task 05.1a).
      return tlsRequest({
        url: `${opts.workerUrl}/artifacts/chunk`,
        method: 'POST',
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
        body: input,
      });
    },
    async heartbeat() {
      return tlsRequest({
        url: `${opts.workerUrl}/heartbeat`,
        method: 'POST',
        certFile: opts.certFile,
        keyFile: opts.keyFile,
        caFile: opts.caFile,
      });
    },
    stop() {
      projector.stop();
    },
  };
}

type ProjectedEventLike = { type: string; [key: string]: unknown };
