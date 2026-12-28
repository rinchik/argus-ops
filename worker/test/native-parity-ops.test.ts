import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createExecutionServer } from '../src/execution-server.js';
import { FakePiProcess } from '../src/pi-process.js';
import { FileService } from '../src/file-service.js';
import { TerminalManager } from '../src/terminal.js';
import { MediaStaging } from '../src/media-staging.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function base(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { protocolVersion: 1, kind: 'request', id: 'cmd-1', epoch: 1, ...overrides };
}

describe('file/terminal/media execution ops (09.1a4)', () => {
  it('serves roots/list/read, denies writes without approval, and stages media', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-parity-'));
    const root = join(dir, 'project');
    mkdirSync(root);
    writeFileSync(join(root, 'note.txt'), 'synthetic note');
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
        fileService: new FileService({
          roots: [root],
          secret: 'test-secret',
          approve: () => false,
        }),
        terminalManager: new TerminalManager({ roots: [root], authenticatedRecently: true }),
        mediaStaging: new MediaStaging(join(dir, 'media')),
        leaseCheck: () => true,
      },
      new FakePiProcess(),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const call = async (body: Record<string, unknown>) => {
      const res = await fetch(`http://127.0.0.1:${port}/commands`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };
    try {
      const roots = await call(base({ id: 'r1', op: 'file_roots' }));
      expect(roots.status).toBe(200);
      const rootsList = roots.json['roots'] as { handle: string }[];
      expect(rootsList).toHaveLength(1);
      const handle = rootsList[0]!.handle;
      const listed = await call(base({ id: 'r2', op: 'file_list', handle }));
      expect(listed.status).toBe(200);
      const entry = (listed.json['entries'] as { handle: string }[])[0]!;
      const read = await call(base({ id: 'r3', op: 'file_read', handle: entry.handle }));
      expect(read.json['content']).toBe('synthetic note');
      const write = await call(
        base({ id: 'r4', op: 'file_write', handle: entry.handle, content: 'x' }),
      );
      expect(write.status).toBe(403);
      const staged = await call(
        base({
          id: 'r5',
          op: 'media_stage',
          taskId: 'task-1',
          dataBase64: Buffer.from('hello').toString('base64'),
        }),
      );
      expect(staged.status).toBe(200);
      const mediaId = String(staged.json['id']);
      const mediaRead = await call(base({ id: 'r6', op: 'media_read', taskId: 'task-1', mediaId }));
      expect(Buffer.from(String(mediaRead.json['dataBase64']), 'base64').toString()).toBe('hello');
      const opened = await call(
        base({ id: 'r7', op: 'terminal_open', terminalId: 't1', cwd: root }),
      );
      expect(opened.status).toBe(200);
      const active = await call(base({ id: 'r8', op: 'terminal_active' }));
      expect(active.json['active']).toEqual(['t1']);
      const closed = await call(base({ id: 'r9', op: 'terminal_close', terminalId: 't1' }));
      expect(closed.json['closed']).toBe(true);
    } finally {
      server.close();
    }
  });

  it('denies parity ops without a held lease', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-parity-lease-'));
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
        fileService: new FileService({ roots: [dir], secret: 'test-secret', approve: () => false }),
        leaseCheck: () => false,
      },
      new FakePiProcess(),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const res = await fetch(`http://127.0.0.1:${port}/commands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(base({ op: 'file_roots' })),
    });
    expect(res.status).toBe(403);
    server.close();
  });
});
