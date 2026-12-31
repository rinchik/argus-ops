import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isReadOnlyRemoteCommand } from '../src/ssh/classify.js';
import { createSshProbeHandler } from '../src/ssh/execution.js';
import { SshError } from '../src/ssh/errors.js';
import { classifySshFailure, probeCommand } from '../src/ssh/probe.js';
import type { SshTarget } from '../src/ssh/config.js';

let dir: string;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

function writeTargets(targets: unknown[]): string {
  dir = mkdtempSync(join(tmpdir(), 'argus-ssh-remote-'));
  mkdirSync(join(dir, 'creds'), { recursive: true });
  writeFileSync(join(dir, 'creds', 'id'), 'k');
  writeFileSync(join(dir, 'creds', 'kh'), 'kh');
  chmodSync(join(dir, 'creds', 'id'), 0o400);
  chmodSync(join(dir, 'creds', 'kh'), 0o400);
  const file = join(dir, 'targets.json');
  writeFileSync(file, JSON.stringify({ targets }));
  return file;
}

const baseTarget = {
  alias: 'dell',
  host: 'dell',
  address: '192.0.2.10',
  port: 22,
  username: 'dell',
  identityRef: 'creds/id',
  knownHostsRef: 'creds/kh',
};

describe('isReadOnlyRemoteCommand (R.23)', () => {
  it('allows reviewed read-only diagnostics beyond the static list', () => {
    for (const command of [
      'uptime',
      'hostname',
      'df -h',
      'free -m',
      'systemctl status nginx',
      'systemctl is-active ssh',
      'journalctl -n 20 -u nginx --no-pager',
      'tail -n 50 /var/log/syslog',
      'ps aux',
      'uname -a',
    ]) {
      expect(isReadOnlyRemoteCommand(command), command).toBe(true);
    }
  });

  it('requires approval for mutations, privilege changes and opaque shell', () => {
    for (const command of [
      'sudo systemctl restart nginx',
      'systemctl restart nginx',
      'systemctl start nginx',
      'rm -rf /tmp/x',
      'uptime; id',
      'uptime && id',
      'cat /var/log/syslog | grep error',
      'journalctl -f',
      '/usr/bin/uptime',
      'cat ~/.ssh/id_ed25519',
      'cat /home/dell/.env',
      'echo $(id)',
      'ls $(pwd)',
      'grep -r secret /etc',
      '',
    ]) {
      expect(isReadOnlyRemoteCommand(command), command).toBe(false);
    }
  });
});

describe('createSshProbeHandler command lanes (R.23)', () => {
  it('runs read-only commands without approval and lists aliases without secrets', async () => {
    const file = writeTargets([baseTarget]);
    const handler = createSshProbeHandler({
      targetsFile: file,
      credentialRoot: dir,
      runner: async (_t, probe) => `ran:${JSON.stringify(probe)}`,
    });
    await expect(handler({ alias: 'dell', probe: 'command', command: 'df -h' })).resolves.toEqual({
      output: 'ran:{"kind":"command","command":"df -h"}',
    });
    const listed = await handler({ alias: '', probe: 'list' });
    const aliases = JSON.parse(listed.output) as { alias: string; identityRef?: string }[];
    expect(aliases).toEqual([
      expect.objectContaining({ alias: 'dell', username: 'dell', host: '192.0.2.10' }),
    ]);
    expect(JSON.stringify(aliases)).not.toContain('creds/id');
  });

  it('requires preApproval for non-read-only commands, then runs once approved', async () => {
    const file = writeTargets([baseTarget]);
    let calls = 0;
    const handler = createSshProbeHandler({
      targetsFile: file,
      credentialRoot: dir,
      runner: async () => {
        calls++;
        return 'done';
      },
    });
    await expect(
      handler({ alias: 'dell', probe: 'command', command: 'systemctl restart nginx' }),
    ).rejects.toMatchObject({ code: 'approval_required' });
    expect(calls).toBe(0);
    await expect(
      handler({
        alias: 'dell',
        probe: 'command',
        command: 'systemctl restart nginx',
        preApproved: true,
      }),
    ).resolves.toEqual({ output: 'done' });
    expect(calls).toBe(1);
  });

  it('health defaults to uptime and log-tail without config explains itself', async () => {
    const file = writeTargets([baseTarget]);
    let seen: unknown = null;
    const handler = createSshProbeHandler({
      targetsFile: file,
      credentialRoot: dir,
      runner: async (_t, probe) => {
        seen = probe;
        return 'ok';
      },
    });
    await handler({ alias: 'dell', probe: 'health' });
    expect(seen).toEqual({ kind: 'health' });
    expect(probeCommand({ kind: 'health' }, baseTarget as SshTarget)).toBe('uptime');
    await expect(handler({ alias: 'dell', probe: 'log-tail', lines: 20 })).rejects.toMatchObject({
      code: 'no_log_configured',
    });
    await expect(handler({ alias: 'nope', probe: 'health' })).rejects.toMatchObject({
      code: 'unknown_alias',
    });
  });
});

describe('classifySshFailure (R.23)', () => {
  it('maps transport, identity and execution failures to distinct categories', () => {
    expect(
      classifySshFailure({
        stderr: 'Warning: Permanently added host. Host key verification failed.',
      }),
    ).toMatchObject({ code: 'host_key_mismatch' });
    expect(classifySshFailure({ stderr: 'Permission denied (publickey).' })).toMatchObject({
      code: 'auth_failed',
    });
    expect(
      classifySshFailure({ code: 127, stderr: 'bash: frobnicate: command not found' }),
    ).toMatchObject({ code: 'remote_missing', exitCode: 127 });
    expect(classifySshFailure({ code: 3, stderr: 'boom' })).toMatchObject({
      code: 'remote_nonzero',
      exitCode: 3,
    });
    expect(classifySshFailure({ code: 255, stderr: 'Connection refused' })).toMatchObject({
      code: 'gateway_failure',
    });
    expect(classifySshFailure({ killed: true, signal: 'SIGTERM' })).toMatchObject({
      code: 'cancelled',
    });
    const error = classifySshFailure({ code: 1, stderr: 'secret detail' });
    expect(error).toBeInstanceOf(SshError);
    expect(error.message).not.toContain('secret detail');
  });
});
