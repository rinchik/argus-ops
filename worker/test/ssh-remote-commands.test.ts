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

describe('isReadOnlyRemoteCommand write vectors (follow-up)', () => {
  it('rejects journalctl/ip forms that write or mutate despite read-only program names', () => {
    for (const command of [
      'journalctl -o file /var/log/journal',
      'journalctl --output=file',
      'journalctl --output=export',
      'journalctl --file=/var/log/journal',
      'journalctl --directory=/etc',
      'ip link set eth0 down',
      'ip addr add 10.0.0.1/24 dev eth0',
      'ip route del default',
      'cat /etc/shadow',
      'cat /proc/1/environ',
    ]) {
      expect(isReadOnlyRemoteCommand(command), command).toBe(false);
    }
    for (const command of [
      'journalctl -n 20 --no-pager',
      'ip addr show',
      'ip link show',
      'ip route show',
    ]) {
      expect(isReadOnlyRemoteCommand(command), command).toBe(true);
    }
  });
});

describe('SSH target configuration refresh (follow-up)', () => {
  it('reloads targets on every probe: changes and alias removal take effect without restart', async () => {
    const file = writeTargets([baseTarget]);
    const seen: { alias: string; address: string; port: number; username: string }[] = [];
    const handler = createSshProbeHandler({
      targetsFile: file,
      credentialRoot: dir,
      runner: async (target) => {
        seen.push({
          alias: target.alias,
          address: target.address,
          port: target.port,
          username: target.username,
        });
        return 'ok';
      },
    });
    await handler({ alias: 'dell', probe: 'health' });
    // Operator edits the declaration: new address/port/user.
    writeFileSync(
      file,
      JSON.stringify({
        targets: [{ ...baseTarget, address: '192.0.2.99', port: 2222, username: 'operator' }],
      }),
    );
    await handler({ alias: 'dell', probe: 'health' });
    expect(seen).toEqual([
      { alias: 'dell', address: '192.0.2.10', port: 22, username: 'dell' },
      { alias: 'dell', address: '192.0.2.99', port: 2222, username: 'operator' },
    ]);
    // Alias removal: the exact alias no longer resolves.
    writeFileSync(file, JSON.stringify({ targets: [{ ...baseTarget, alias: 'dell2026' }] }));
    await expect(handler({ alias: 'dell', probe: 'health' })).rejects.toMatchObject({
      code: 'unknown_alias',
    });
    await handler({ alias: 'dell2026', probe: 'health' });
    expect(seen.at(-1)).toMatchObject({ alias: 'dell2026' });
  });

  it('a singular alias contacts only that exact target', async () => {
    const file = writeTargets([
      baseTarget,
      { ...baseTarget, alias: 'dell2026', address: '192.0.2.11', username: 'dell2026' },
    ]);
    const seen: string[] = [];
    const handler = createSshProbeHandler({
      targetsFile: file,
      credentialRoot: dir,
      runner: async (target) => {
        seen.push(target.alias);
        return 'ok';
      },
    });
    await handler({ alias: 'dell', probe: 'command', command: 'uptime' });
    expect(seen).toEqual(['dell']);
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
