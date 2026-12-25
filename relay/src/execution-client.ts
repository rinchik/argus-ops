import { tlsRequest } from './tls-client.js';
import { EventProjector } from './projection.js';

/**
 * Execution client (task 03.5). The relay pushes commands to
 * the worker and fetches spooled events, projecting every
 * event through the X6 safe projection before forwarding.
 */
export interface ExecutionClient {
  sendCommand(input: {
    id: string;
    runId: string;
    op: string;
  }): Promise<{ status: number; body: string }>;
  fetchEvents(runId: string): Promise<unknown[]>;
  heartbeat(): Promise<{ status: number; body: string }>;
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
