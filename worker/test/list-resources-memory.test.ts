import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createExecutionServer } from '../src/execution-server.js';
import { FakePiProcess } from '../src/pi-process.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function startServer(extra: Record<string, unknown> = {}) {
  dir = mkdtempSync(join(tmpdir(), 'argus-list-resources-'));
  const agentDir = join(dir, 'agent');
  mkdirSync(join(agentDir, 'skills', 'homelab'), { recursive: true });
  writeFileSync(join(agentDir, 'skills', 'homelab', 'SKILL.md'), '# homelab');
  writeFileSync(join(agentDir, 'settings.json'), '{"secret":"never-read"}');
  const server = createExecutionServer(
    {
      workerId: 'worker-1',
      enabled: true,
      piExecutable: '/fake/pi',
      piAgentDir: agentDir,
      piSessionDir: join(dir, 'sessions'),
      executionPort: 0,
      allowedClientFingerprints: [],
      journalDir: join(dir, 'journal'),
      leaseCheck: () => false,
      ...extra,
    } as never,
    new FakePiProcess(),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as { port: number }).port, agentDir };
}

async function call(port: number, body: Record<string, unknown>) {
  const res = await fetch(`http://127.0.0.1:${port}/commands`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ protocolVersion: 1, kind: 'request', epoch: 1, ...body }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('worker resource/memory ops (09.1a3)', () => {
  it('list_resources scans the authoritative agent dir without a lease', async () => {
    const { server, port } = await startServer();
    try {
      const { status, body } = await call(port, { id: 'res-1', op: 'list_resources' });
      expect(status).toBe(200);
      const resources = body['resources'] as { name: string; kind: string }[];
      expect(resources.map((r) => r.name)).toContain('homelab');
      expect(JSON.stringify(body)).not.toContain('never-read');
    } finally {
      server.close();
    }
  });

  it('list_memory and update_memory use the shared store; update needs a lease', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-list-resources-'));
    const memoryDir = join(dir, 'memory');
    const { server, port } = await startServer({ memoryDir });
    try {
      expect((await call(port, { id: 'm-1', op: 'list_memory' })).body).toMatchObject({
        records: [],
      });
      const denied = await call(port, {
        id: 'm-2',
        op: 'update_memory',
        memoryId: 'MEMORY.md',
        text: 'value',
      });
      expect(denied.status).toBe(403);
    } finally {
      server.close();
    }
  });

  it('update_memory appends and list_memory re-reads the same file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-list-resources-'));
    const memoryDir = join(dir, 'memory');
    const { server, port } = await startServer({ memoryDir, leaseCheck: () => true });
    try {
      const updated = await call(port, {
        id: 'm-3',
        op: 'update_memory',
        memoryId: 'MEMORY.md',
        text: 'value',
      });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({ record: { id: 'MEMORY.md' } });
      const listed = await call(port, { id: 'm-4', op: 'list_memory' });
      const records = listed.body['records'] as { id: string; text: string }[];
      expect(records).toHaveLength(1);
      expect(records[0]?.id).toBe('MEMORY.md');
      expect(records[0]?.text).toContain('value');
    } finally {
      server.close();
    }
  });
});
