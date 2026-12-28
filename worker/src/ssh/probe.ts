import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { renderSshConfig, type SshTarget } from './config.js';

const execFileAsync = promisify(execFile);

/**
 * Structured read-only SSH probes (09.0a, 09.1a3). Health/log
 * commands are built from the target's declared diagnostic
 * paths (shell-quoted, validated at declaration load); a
 * `command` probe runs only a byte-identical member of the
 * target's operator-approved command list. No other
 * caller-supplied string reaches the remote shell.
 */
export type SshProbe =
  | { readonly kind: 'health' }
  | { readonly kind: 'log-tail'; readonly lines: number }
  | { readonly kind: 'command'; readonly command: string };

const DEFAULT_HEALTH_FILE = '/srv/synthetic/health.txt';
const DEFAULT_LOG_FILE = '/srv/synthetic/service.log';

/** Single-quote a validated remote path (declaration regex
 *  already excludes quotes and shell metacharacters). */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function probeCommand(probe: SshProbe, target?: SshTarget): string {
  switch (probe.kind) {
    case 'health':
      return `cat ${shellQuote(target?.diagnostics?.healthFile ?? DEFAULT_HEALTH_FILE)}`;
    case 'log-tail': {
      if (!Number.isInteger(probe.lines) || probe.lines < 1 || probe.lines > 200) {
        throw new Error('log-tail lines must be an integer between 1 and 200');
      }
      return `tail -n ${probe.lines} ${shellQuote(target?.diagnostics?.logFile ?? DEFAULT_LOG_FILE)}`;
    }
    case 'command':
      // Exact-match validation happens in the probe handler
      // against the target declaration before this is called.
      return probe.command;
  }
}

export async function runSshProbe(
  target: SshTarget,
  probe: SshProbe,
  options: {
    readonly credentialRoot: string;
    readonly proxy?: { readonly host: string; readonly port: number };
  },
): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'argus-ssh-'));
  const configFile = join(dir, 'config');
  writeFileSync(
    configFile,
    renderSshConfig(target, {
      credentialRoot: options.credentialRoot,
      configDir: dir,
      proxy: options.proxy,
    }),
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
      probeCommand(probe, target),
    ],
    { timeout: 30_000, maxBuffer: 64 * 1024 },
  );
  return stdout;
}
