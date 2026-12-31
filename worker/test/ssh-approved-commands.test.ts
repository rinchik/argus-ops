import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSshProbeHandler } from '../src/ssh/execution.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('exact-approved SSH commands (09.1a3)', () => {
  it('runs only byte-identical approved commands', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-ssh-cmd-'));
    mkdirSync(join(dir, 'creds'), { recursive: true });
    writeFileSync(join(dir, 'creds', 'id'), 'k');
    writeFileSync(join(dir, 'creds', 'kh'), 'kh');
    chmodSync(join(dir, 'creds', 'id'), 0o400);
    chmodSync(join(dir, 'creds', 'kh'), 0o400);
    const targetsFile = join(dir, 'targets.json');
    writeFileSync(
      targetsFile,
      JSON.stringify({
        targets: [
          {
            alias: 'svc-1',
            host: 'svc.internal',
            address: '10.0.0.5',
            port: 2222,
            username: 'argus-probe',
            identityRef: 'creds/id',
            knownHostsRef: 'creds/kh',
            diagnostics: { healthFile: '/var/lib/svc/health.txt' },
            approvedCommands: ['systemctl is-active svc.service'],
          },
        ],
      }),
    );
    let seen: unknown = null;
    const handler = createSshProbeHandler({
      targetsFile,
      credentialRoot: dir,
      runner: async (_t, probe) => {
        seen = probe;
        return 'active\n';
      },
    });
    await expect(
      handler({ alias: 'svc-1', probe: 'command', command: 'systemctl is-active svc.service' }),
    ).resolves.toEqual({ output: 'active\n' });
    expect(seen).toMatchObject({ kind: 'command', command: 'systemctl is-active svc.service' });
    // Near-miss and destructive variants are denied before contact.
    await expect(
      handler({ alias: 'svc-1', probe: 'command', command: 'systemctl is-active svc.service; id' }),
    ).rejects.toMatchObject({ code: 'approval_required' });
    await expect(
      handler({ alias: 'svc-1', probe: 'command', command: 'sudo systemctl restart svc' }),
    ).rejects.toMatchObject({ code: 'approval_required' });
    await expect(
      handler({ alias: 'unknown', probe: 'command', command: 'id' }),
    ).rejects.toMatchObject({ code: 'unknown_alias' });
  });
});
