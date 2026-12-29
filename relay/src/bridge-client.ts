import type { RelayConfig } from './config.js';
import { tlsRequest } from './tls-client.js';

/**
 * Bridge client (task 03.5). Initiates outbound mTLS calls to
 * the control-plane bridge only; it never listens. Reconnect
 * uses exponential backoff capped at 30s and stops explicitly.
 */
export interface BridgeCommandRow {
  id: string;
  run_id: string;
  op: string;
  payload_json: string;
  epoch: number;
  status: string;
}

export interface BridgeClient {
  readonly bridgeUrl: string;
  register(workerId: string, epoch: number): Promise<{ status: number; body: string }>;
  status(): Promise<{ status: number; body: string }>;
  claim(workerId: string, epoch: number): Promise<{ status: number; body: string }>;
  currentEpoch(): Promise<{ status: number; body: string }>;
  activeRuns(workerId: string, epoch: number): Promise<{ status: number; body: string }>;
  ack(
    commandId: string,
    workerId: string,
    epoch: number,
  ): Promise<{ status: number; body: string }>;
  complete(
    commandId: string,
    workerId: string,
    epoch: number,
    responseDigest: string,
    responseBody: string,
  ): Promise<{ status: number; body: string }>;
  reject(
    commandId: string,
    workerId: string,
    epoch: number,
    reason?: string,
  ): Promise<{ status: number; body: string }>;
  appendEvent(input: {
    runId: string;
    cursor: number;
    type: string;
    payloadJson: string;
    epoch: number;
    transient?: boolean;
  }): Promise<{ status: number; body: string }>;
  startReconnect(onFailure: () => void): void;
  stop(): void;
}

export function createBridgeClient(config: RelayConfig): BridgeClient {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let stopped = false;

  const client: BridgeClient = {
    bridgeUrl: config.bridgeUrl,
    async register(workerId, epoch) {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/register`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: {
          protocolVersion: 1,
          kind: 'request',
          id: `relay-register-${Date.now()}`,
          epoch,
          op: 'register',
          workerId,
          version: '0.1.0',
          capabilities: ['submit', 'abort'],
        },
      });
    },
    async status() {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/status`,
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
      });
    },
    async currentEpoch() {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/epoch`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: '{}',
      });
    },
    async activeRuns(workerId, epoch) {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/commands/active`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: JSON.stringify({ workerId, epoch }),
      });
    },
    async claim(workerId, epoch) {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/commands/claim`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: { workerId, epoch },
      });
    },
    async ack(commandId, workerId, epoch) {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/commands/ack`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: { commandId, workerId, epoch },
      });
    },
    async complete(commandId, workerId, epoch, responseDigest, responseBody) {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/commands/complete`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: { commandId, workerId, epoch, responseDigest, responseBody },
      });
    },
    async reject(commandId, workerId, epoch, reason) {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/commands/reject`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: { commandId, workerId, epoch, ...(reason ? { reason } : {}) },
      });
    },
    async appendEvent(input) {
      return tlsRequest({
        url: `${config.bridgeUrl}/bridge/events`,
        method: 'POST',
        certFile: config.bridgeClientCertFile,
        keyFile: config.bridgeClientKeyFile,
        caFile: config.bridgeCaFile,
        body: input,
      });
    },
    startReconnect(onFailure) {
      stopped = false;
      const schedule = (): void => {
        if (stopped) return;
        const delay = Math.min(30_000, 1_000 * 2 ** attempt);
        timer = setTimeout(() => {
          if (stopped) return;
          attempt += 1;
          onFailure();
          schedule();
        }, delay);
      };
      schedule();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
  return client;
}
