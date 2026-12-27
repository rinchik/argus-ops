import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { renderSshConfig, type SshTarget } from './config.js';

const execFileAsync = promisify(execFile);

/**
 * Structured read-only SSH probes (09.0a). The remote
 * command is built here from an enum — callers choose a
 * probe kind and a validated numeric tail count only.
 * No caller-supplied strings reach the shell.
 */
export type SshProbe =
  { readonly kind: 'health' } | { readonly kind: 'log-tail'; readonly lines: number };

const PROBE_COMMANDS: Record<SshProbe['kind'], (probe: SshProbe) => string> = {
  health: () => 'cat /srv/synthetic/health.txt',
  'log-tail': (probe) => {
    if (probe.kind !== 'log-tail') return '';
    if (!Number.isInteger(probe.lines) || probe.lines < 1 || probe.lines > 200) {
      throw new Error('log-tail lines must be an integer between 1 and 200');
    }
    return `tail -n ${probe.lines} /srv/synthetic/service.log`;
  },
};

export function probeCommand(probe: SshProbe): string {
  return PROBE_COMMANDS[probe.kind](probe);
}

export async function runSshProbe(
  target: SshTarget,
  probe: SshProbe,
  options: { readonly credentialRoot: string },
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'argus-ssh-'));
  const configFile = join(dir, 'config');
  writeFileSync(
    configFile,
    renderSshConfig(target, { credentialRoot: options.credentialRoot, configDir: dir }),
    {
      mode: 0o400,
    },
  );
  const { stdout } = await execFileAsync(
    'ssh',
    [
      '-F',
      configFile,
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'BatchMode=yes',
      '-o',
      'ConnectTimeout=10',
      '-o',
      'RequestTTY=no',
      target.alias,
      probeCommand(probe),
    ],
    { timeout: 30_000, maxBuffer: 64 * 1024 },
  );
  return stdout;
}
