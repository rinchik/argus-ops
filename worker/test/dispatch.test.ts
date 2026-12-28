import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createExecutionServer } from '../src/execution-server.js';
import { FakePiProcess } from '../src/pi-process.js';
import { CommandJournal } from '../src/command-journal.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function listen(server: ReturnType<typeof createExecutionServer>): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as { port: number }).port;
}

function submitBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: 1,
    kind: 'request',
    id: 'cmd-1',
    epoch: 1,
    op: 'submit',
    sessionId: 'session-1',
    prompt: 'hello pi',
    ...overrides,
  };
}

describe('execution dispatch (04.9b)', () => {
  it('validates typed submit, journals before effect, spools events, drains legacy poll', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-'));
    const journalDir = join(dir, 'journal');
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: [],
        journalDir,
      },
      new FakePiProcess(),
    );
    const port = await listen(server);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(submitBody()),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { op: string; runId: string; sessionId: string };
      expect(body).toMatchObject({ op: 'submit', runId: 'run-cmd-1', sessionId: 'session-1' });
      expect(new CommandJournal(journalDir).pending()).toEqual([]);
      const eventsRes = await fetch(`http://127.0.0.1:${port}/events?runId=run-cmd-1`);
      const events = (await eventsRes.json()) as { events: unknown[] };
      expect(events.events.length).toBeGreaterThan(0);
      const drained = (await (
        await fetch(`http://127.0.0.1:${port}/events?runId=run-cmd-1`)
      ).json()) as {
        events: unknown[];
      };
      expect(drained.events).toEqual([]);
    } finally {
      server.close();
    }
  });

  it('dedups identical retries durably and conflicts on changed bodies', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-'));
    const pi = new FakePiProcess();
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: [],
        journalDir: join(dir, 'journal'),
      },
      pi,
    );
    const port = await listen(server);
    const post = (body: unknown) =>
      fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    try {
      expect((await post(submitBody())).status).toBe(200);
      const retry = await post(submitBody());
      expect(retry.status).toBe(200);
      expect(((await retry.json()) as { duplicate?: boolean }).duplicate).toBe(true);
      // Only one effect: a single run.started in the spool.
      const events = (await (
        await fetch(`http://127.0.0.1:${port}/events?runId=run-cmd-1&afterCursor=0`)
      ).json()) as { events: { type: string }[] };
      expect(events.events.filter((e) => e.type === 'run.started')).toHaveLength(1);
      expect((await post(submitBody({ prompt: 'different' }))).status).toBe(409);
    } finally {
      server.close();
    }
  });

  it('replays by cursor without draining, denies lease loss and unlisted models, 501s other ops', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-'));
    let lease = true;
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: [],
        journalDir: join(dir, 'journal'),
        leaseCheck: () => lease,
        modelAllowlist: ['local-1'],
      },
      new FakePiProcess(),
    );
    const port = await listen(server);
    const post = (body: unknown) =>
      fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    try {
      expect((await post(submitBody({ modelId: 'cloud-model' }))).status).toBe(403);
      expect(
        (await post(submitBody({ op: 'events', id: 'cmd-2', runId: 'run-cmd-1', afterCursor: 0 })))
          .status,
      ).toBe(501);
      lease = false;
      expect((await post(submitBody())).status).toBe(403);
      lease = true;
      expect((await post(submitBody())).status).toBe(200);
      const replay1 = (await (
        await fetch(`http://127.0.0.1:${port}/events?runId=run-cmd-1&afterCursor=0`)
      ).json()) as { events: { cursor: number }[]; nextCursor: number };
      expect(replay1.nextCursor).toBe(3);
      const replay2 = (await (
        await fetch(`http://127.0.0.1:${port}/events?runId=run-cmd-1&afterCursor=0`)
      ).json()) as { events: { cursor: number }[] };
      expect(replay2.events).toEqual(replay1.events);
      const tail = (await (
        await fetch(`http://127.0.0.1:${port}/events?runId=run-cmd-1&afterCursor=2`)
      ).json()) as { events: { cursor: number }[] };
      expect(tail.events.map((e) => e.cursor)).toEqual([3]);
    } finally {
      server.close();
    }
  });

  it('rejects clients whose fingerprint is not allowlisted', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-'));
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: ['00'.repeat(32)],
        journalDir: join(dir, 'journal'),
      },
      new FakePiProcess(),
    );
    const port = await listen(server);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      expect(res.status).toBe(401);
    } finally {
      server.close();
    }
  });

  it('refuses TLS configuration without a fingerprint allowlist', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-'));
    expect(() =>
      createExecutionServer(
        {
          workerId: 'worker-1',
          enabled: true,
          piExecutable: '/fake/pi',
          piAgentDir: '/fake/agent',
          piSessionDir: '/fake/sessions',
          executionPort: 0,
          certFile: '/tmp/cert.pem',
          keyFile: '/tmp/key.pem',
          allowedClientFingerprints: [],
          journalDir: join(dir, 'journal'),
        },
        new FakePiProcess(),
      ),
    ).toThrow(/fingerprint allowlist/);
  });
});

describe('execution shutdown (04.9e2)', () => {
  it('drains via onShutdown and only then acknowledges', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-'));
    let stopped = false;
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: [],
        journalDir: join(dir, 'journal'),
        onShutdown: async () => {
          stopped = true;
        },
      },
      new FakePiProcess(),
    );
    const port = await listen(server);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'shutdown-1',
          epoch: 1,
          op: 'shutdown',
        }),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ op: 'shutdown', stopped: true });
      expect(stopped).toBe(true);
    } finally {
      server.close();
    }
  });
});

describe('execution grant commands (04.9e4)', () => {
  it('installs a one-use grant and clears the queue', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-worker-'));
    const { GrantStore } = await import('../src/grant-store.js');
    const grants = new GrantStore();
    const server = createExecutionServer(
      {
        workerId: 'worker-1',
        enabled: true,
        piExecutable: '/fake/pi',
        piAgentDir: '/fake/agent',
        piSessionDir: '/fake/sessions',
        executionPort: 0,
        allowedClientFingerprints: [],
        journalDir: join(dir, 'journal'),
        grants,
      },
      new FakePiProcess(),
    );
    const port = await listen(server);
    try {
      const grant = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'grant-1',
          epoch: 1,
          op: 'grant',
          runId: 'run-1',
          tool: 'bash',
          args: { command: 'touch marker' },
          expiresAt: Date.now() + 60_000,
        }),
      });
      expect(grant.status).toBe(200);
      expect(await grant.json()).toMatchObject({ op: 'grant', granted: true });
      const { toolCallDigest } = await import('../src/pi-extension/gate.js');
      const digest = toolCallDigest({ name: 'bash', args: { command: 'touch marker' } });
      expect(grants.consume(digest, 'run-1')).toBe(true);
      expect(grants.consume(digest, 'run-1')).toBe(false);
      const cleared = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          protocolVersion: 1,
          kind: 'request',
          id: 'clear-1',
          epoch: 1,
          op: 'clear_queue',
          runId: 'run-1',
        }),
      });
      expect(cleared.status).toBe(200);
      expect(await cleared.json()).toMatchObject({ op: 'clear_queue', cleared: true });
    } finally {
      server.close();
    }
  });
});

describe('worker session discovery (04.9e7c)', () => {
  it('lists Pi session files by header id', async () => {
    const { discoverSessions } = await import('../src/execution-server.js');
    dir = mkdtempSync(join(tmpdir(), 'argus-sessions-'));
    writeFileSync(
      join(dir, '2026-12-27T00-00-00-000Z_header-1.jsonl'),
      [
        JSON.stringify({
          type: 'session',
          version: 3,
          id: 'header-1',
          timestamp: '2026-12-27T00:00:00Z',
        }),
        JSON.stringify({ type: 'message', role: 'user', content: 'hi' }),
        JSON.stringify({ type: 'message', role: 'assistant', content: 'yo' }),
        '',
      ].join('\n'),
    );
    expect(discoverSessions(dir)).toEqual([
      {
        id: 'header-1',
        title: 'hi',
        status: 'idle',
        messageCount: 2,
        updatedAt: '2026-12-27T00:00:00Z',
      },
    ]);
    expect(discoverSessions(join(dir, 'missing'))).toEqual([]);
  });
});
