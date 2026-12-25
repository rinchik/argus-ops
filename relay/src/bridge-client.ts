import type { RelayConfig } from './config.js';

/**
 * Bridge client (task 03.2a scaffold). The relay initiates
 * outbound connections to the control-plane bridge only; it
 * never listens for calls. Transport (mTLS) lands in 03.3 —
 * until then every operation reports 'not implemented' rather
 * than silently succeeding.
 */
export interface BridgeClient {
  readonly bridgeUrl: string;
  connect(): { connected: boolean; reason: string };
}

export function createBridgeClient(config: RelayConfig): BridgeClient {
  return {
    bridgeUrl: config.bridgeUrl,
    connect() {
      return { connected: false, reason: 'mTLS bridge transport not implemented (03.3)' };
    },
  };
}
