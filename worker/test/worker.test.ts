import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from '../src/config.js';
import { createExecutionServer } from '../src/execution-server.js';
import { FakePiProcess } from '../src/pi-process.js';

describe('worker config (03.2)', () => {
  it('uses safe fake defaults and never reads control-plane secrets', () => {
    const config = loadWorkerConfig({
      ARGUS_API_TOKEN: 'fake-token-must-not-leak',
      ARGUS_WEB_SESSION_SECRET: 'fake-secret-must-not-leak',
      ARGUS_DISCORD_TOKEN: 'fake-discord-must-not-leak',
    } as NodeJS.ProcessEnv);
    expect(config.enabled).toBe(false);
    expect(config.workerId).toBe('worker-1');
    expect(JSON.stringify(config)).not.toContain('fake-');
  });

  it('accepts explicit fake paths and rejects a bad port', () => {
    const config = loadWorkerConfig({
      WORKER_ID: 'worker-synthetic',
      WORKER_ENABLED: 'true',
      WORKER_PI_EXECUTABLE: '/fake/pi',
      WORKER_PI_AGENT_DIR: '/fake/agent',
      WORKER_PI_SESSION_DIR: '/fake/sessions',
      WORKER_EXECUTION_PORT: '8092',
    } as NodeJS.ProcessEnv);
    expect(config.piExecutable).toBe('/fake/pi');
    expect(config.piAgentDir).toBe('/fake/agent');
    expect(() => loadWorkerConfig({ WORKER_EXECUTION_PORT: '99999' } as NodeJS.ProcessEnv)).toThrow(
      /invalid worker configuration/,
    );
  });
});

describe('fake Pi process (03.2)', () => {
  it('emits a deterministic started/delta/done sequence', () => {
    const pi = new FakePiProcess();
    const events: string[] = [];
    pi.onEvent((event) => events.push(event.type));
    pi.start('run-1');
    expect(events).toEqual(['run.started', 'run.delta', 'run.done']);
    expect(pi.isActive('run-1')).toBe(true);
    pi.abort('run-1');
    expect(pi.isActive('run-1')).toBe(false);
  });
});

describe('execution server scaffold (03.2)', () => {
  it('accepts register and returns 501 for unimplemented operations', async () => {
    const server = createExecutionServer(loadWorkerConfig({} as NodeJS.ProcessEnv));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no address');
    try {
      const register = await fetch(`http://127.0.0.1:${address.port}/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'r1',
          epoch: 1,
          op: 'register',
          workerId: 'worker-1',
          version: '0.1.0',
          capabilities: [],
        }),
      });
      expect(register.status).toBe(200);
      expect((await register.json()) as { accepted: boolean }).toMatchObject({ accepted: true });

      const submit = await fetch(`http://127.0.0.1:${address.port}/`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'r2',
          epoch: 1,
          op: 'submit',
          sessionId: 's1',
          prompt: 'hi',
        }),
      });
      expect(submit.status).toBe(501);

      const bad = await fetch(`http://127.0.0.1:${address.port}/`, {
        method: 'POST',
        body: 'not json',
      });
      expect(bad.status).toBe(400);
    } finally {
      server.close();
    }
  });
});
