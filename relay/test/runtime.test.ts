import { describe, expect, it } from 'vitest';
import { RelayRuntime } from '../src/runtime.js';
import type { BridgeClient, BridgeCommandRow } from '../src/bridge-client.js';
import type { ExecutionClient } from '../src/execution-client.js';

let activeRunIds: string[] = [];
let relayEpoch = 1;

function stubBridge(
  initial: BridgeCommandRow[],
  failAckFirst = false,
): {
  bridge: BridgeClient;
  claimed: BridgeCommandRow[];
  appended: unknown[];
  completed: string[];
} {
  const queue = [...initial];
  const claimed: BridgeCommandRow[] = [];
  const appended: unknown[] = [];
  const completed: string[] = [];
  let ackCalls = 0;
  const bridge: BridgeClient = {
    bridgeUrl: 'https://bridge.test',
    async register() {
      return { status: 200, body: '{}' };
    },
    async status() {
      return { status: 200, body: '{}' };
    },
    async claim() {
      const command = queue.shift() ?? null;
      if (command) claimed.push(command);
      return { status: 200, body: JSON.stringify({ command }) };
    },
    async activeRuns() {
      return { status: 200, body: JSON.stringify({ runIds: activeRunIds }) };
    },
    async currentEpoch() {
      return { status: 200, body: JSON.stringify({ epoch: relayEpoch }) };
    },
    async ack() {
      ackCalls += 1;
      return { status: failAckFirst && ackCalls === 1 ? 500 : 200, body: '{}' };
    },
    async complete(commandId) {
      completed.push(commandId);
      return { status: 200, body: '{}' };
    },
    async reject() {
      return { status: 200, body: '{}' };
    },
    async appendEvent(input) {
      appended.push(input);
      return { status: 200, body: '{}' };
    },
    startReconnect() {},
    stop() {},
  };
  return { bridge, claimed, appended, completed };
}

function submitCommand(id: string, epoch = 1): BridgeCommandRow {
  return {
    id,
    run_id: `run-${id}`,
    op: 'submit',
    payload_json: JSON.stringify({
      protocolVersion: 1,
      kind: 'request',
      id,
      epoch,
      op: 'submit',
      sessionId: 's-1',
      prompt: 'hello',
    }),
    epoch,
    status: 'pending',
  };
}

function stubExecution(workerStatus = 200): ExecutionClient & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    async sendCommand(input) {
      calls.push(input);
      return {
        status: workerStatus,
        body: JSON.stringify({ op: 'submit', runId: `run-${input.id}` }),
      };
    },
    async fetchEvents(runId, afterCursor = 0) {
      if (afterCursor > 0) return { events: [], nextCursor: afterCursor };
      return {
        events: [
          { type: 'run.started', cursor: 1, runId },
          { type: 'run.delta', cursor: 2, text: 'hello ', runId },
          { type: 'run.done', cursor: 3, runId },
        ],
        nextCursor: 3,
      };
    },
    async heartbeat() {
      return { status: 200, body: '{}' };
    },
    async uploadArtifactChunk() {
      return { status: 200, body: '{}' };
    },
    stop() {},
  };
}

describe('relay runtime (04.9c)', () => {
  it('forwards generate_title without a modelId for automatic selection', async () => {
    const command: BridgeCommandRow = {
      id: 'cmd-title',
      run_id: 'run-cmd-title',
      op: 'generate_title',
      payload_json: JSON.stringify({
        protocolVersion: 1,
        kind: 'request',
        id: 'cmd-title',
        epoch: 1,
        op: 'generate_title',
        sessionId: 'native-1',
      }),
      epoch: 1,
      status: 'pending',
    };
    const { bridge, completed } = stubBridge([command]);
    const execution = stubExecution();
    const runtime = new RelayRuntime({
      bridge,
      execution,
      workerId: 'worker-1',
      epoch: 1,
      pollIntervalMs: 10,
    });
    await runtime.tick();
    expect(execution.calls).toEqual([
      expect.objectContaining({ op: 'generate_title', sessionId: 'native-1' }),
    ]);
    expect(execution.calls[0]).not.toHaveProperty('modelId');
    expect(completed).toContain('cmd-title');
  });

  it('forwards file/terminal/media ops to the worker (06.1-06.3)', async () => {
    const fileCommand: BridgeCommandRow = {
      id: 'cmd-file',
      run_id: 'run-cmd-file',
      op: 'file_roots',
      payload_json: JSON.stringify({
        protocolVersion: 1,
        kind: 'request',
        id: 'cmd-file',
        epoch: 1,
        op: 'file_roots',
      }),
      epoch: 1,
      status: 'pending',
    };
    const { bridge, completed } = stubBridge([fileCommand]);
    const execution = stubExecution();
    const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
    await runtime.tick();
    expect(execution.calls).toHaveLength(1);
    expect(execution.calls[0]).toMatchObject({ op: 'file_roots', epoch: 1 });
    expect(completed).toContain('cmd-file');
  });

  it('dispatches a claimed command once and pumps events by cursor', async () => {
    const { bridge, appended } = stubBridge([submitCommand('cmd-1')]);
    const execution = stubExecution();
    const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
    await runtime.tick();
    expect(execution.calls).toHaveLength(1);
    expect((execution.calls[0] as { id: string }).id).toBe('cmd-1');
    // First tick dispatched; second tick pumps (cursor tracking set on dispatch).
    await runtime.tick();
    expect(appended.map((a) => (a as { cursor: number }).cursor)).toEqual([1, 2, 3]);
    expect(runtime.cursorFor('run-cmd-1')).toBe(3);
    runtime.stop();
  });

  it('retries a lost ack without redispatching', async () => {
    const { bridge, completed } = stubBridge([submitCommand('cmd-2')], true);
    const execution = stubExecution();
    const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
    await runtime.tick(); // ack fails once, pending retained
    await runtime.tick(); // retry completes
    expect(execution.calls).toHaveLength(1);
    expect(completed).toContain('cmd-2');
    runtime.stop();
  });

  it('rejects stale-epoch commands without dispatching', async () => {
    const { bridge, claimed } = stubBridge([submitCommand('cmd-3', 99)]);
    const execution = stubExecution();
    const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
    await runtime.tick();
    expect(claimed).toHaveLength(1);
    expect(execution.calls).toHaveLength(0);
    runtime.stop();
  });

  it('rejects worker failures terminally and never replays', async () => {
    const { bridge } = stubBridge([submitCommand('cmd-4')]);
    const execution = stubExecution(403);
    const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
    await runtime.tick();
    await runtime.tick();
    expect(execution.calls).toHaveLength(1);
    runtime.stop();
  });
});

describe('relay compact dispatch (follow-up)', () => {
  it('dispatches abort_compaction while a compact is still in flight', async () => {
    const compactCommand: BridgeCommandRow = {
      id: 'cmd-compact',
      run_id: 'run-cmd-compact',
      op: 'session_command',
      payload_json: JSON.stringify({
        protocolVersion: 1,
        kind: 'request',
        id: 'cmd-compact',
        epoch: 1,
        op: 'session_command',
        sessionId: 's-1',
        command: { type: 'compact' },
      }),
      epoch: 1,
      status: 'pending',
    };
    const abortCommand: BridgeCommandRow = {
      id: 'cmd-abort-compact',
      run_id: 'run-cmd-abort-compact',
      op: 'session_command',
      payload_json: JSON.stringify({
        protocolVersion: 1,
        kind: 'request',
        id: 'cmd-abort-compact',
        epoch: 1,
        op: 'session_command',
        sessionId: 's-1',
        command: { type: 'abort_compaction' },
      }),
      epoch: 1,
      status: 'pending',
    };
    const { bridge } = stubBridge([compactCommand, abortCommand]);
    const calls: unknown[] = [];
    let releaseCompact!: () => void;
    const compactGate = new Promise<void>((resolve) => {
      releaseCompact = resolve;
    });
    const execution: ExecutionClient & { calls: unknown[] } = {
      calls,
      async sendCommand(input) {
        calls.push(input);
        if (input.id === 'cmd-compact') await compactGate;
        return { status: 200, body: JSON.stringify({ op: 'session_command' }) };
      },
      async fetchEvents() {
        return { events: [], nextCursor: 0 };
      },
      async heartbeat() {
        return { status: 200, body: '{}' };
      },
      async uploadArtifactChunk() {
        return { status: 200, body: '{}' };
      },
      stop() {},
    };
    const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
    await runtime.tick(); // compact starts in background, tick returns
    await runtime.tick(); // abort must be dispatched without waiting for compact
    expect(calls.map((c) => (c as { id: string }).id)).toEqual([
      'cmd-compact',
      'cmd-abort-compact',
    ]);
    releaseCompact();
    await new Promise((resolve) => setTimeout(resolve, 20));
    runtime.stop();
  });
});

describe('relay restart recovery (04.9e4)', () => {
  it('resumes pumping in-flight runs from cursor 0 on start', async () => {
    activeRunIds = ['run-cmd-1'];
    try {
      const { bridge, appended } = stubBridge([]);
      const execution = stubExecution();
      const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
      await runtime.start();
      await runtime.tick();
      expect(appended.map((a) => (a as { cursor: number }).cursor)).toEqual([1, 2, 3]);
      expect(runtime.cursorFor('run-cmd-1')).toBe(3);
      runtime.stop();
    } finally {
      activeRunIds = [];
    }
  });
});

describe('relay epoch sync (04.9e7b)', () => {
  it('adopts a newer fence epoch and re-registers', async () => {
    relayEpoch = 2;
    try {
      const { bridge } = stubBridge([submitCommand('cmd-2', 2)]);
      const execution = stubExecution();
      const runtime = new RelayRuntime({ workerId: 'worker-1', epoch: 1, bridge, execution });
      await runtime.tick();
      expect(execution.calls).toHaveLength(1);
      expect((execution.calls[0] as { epoch: number }).epoch).toBe(2);
      runtime.stop();
    } finally {
      relayEpoch = 1;
    }
  });
});
