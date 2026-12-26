import { mkdtempSync, rmSync } from 'node:fs';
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

describe('execution dispatch (03.5)', () => {
  it('journals before effect, spools events, and drains the spool', async () => {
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
        body: JSON.stringify({ id: 'cmd-1', runId: 'run-1', op: 'submit' }),
      });
      expect(res.status).toBe(200);
      expect(new CommandJournal(journalDir).pending()).toEqual([]);
      const eventsRes = await fetch(`http://127.0.0.1:${port}/events?runId=run-1`);
      const events = (await eventsRes.json()) as { events: unknown[] };
      expect(events.events.length).toBeGreaterThan(0);
      const drained = (await (
        await fetch(`http://127.0.0.1:${port}/events?runId=run-1`)
      ).json()) as {
        events: unknown[];
      };
      expect(drained.events).toEqual([]);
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
});
