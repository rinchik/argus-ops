import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { renderSshConfig, type SshTarget } from './config.js';
import { SshError } from './errors.js';

const execFileAsync = promisify(execFile);

/**
 * Structured SSH execution (09.0a, 09.1a3, R.23). Health
 * uses the target's declared diagnostic path when present
 * and an ordinary `uptime` diagnostic otherwise — never a
 * synthetic fixture file. Log-tail requires a configured
 * log file. `command` probes run a caller-validated remote
 * command (read-only, exact-approved, or pre-approved by
 * the gate) as a single `ssh` argv element; no caller
 * string is ever interpolated into a local shell.
 */
export type SshProbe =
  | { readonly kind: 'health' }
  | { readonly kind: 'log-tail'; readonly lines: number }
  | { readonly kind: 'command'; readonly command: string };

export const MAX_SSH_OUTPUT_CHARS = 16_384;

/** Single-quote a validated remote path (declaration regex
 *  already excludes quotes and shell metacharacters). */
function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function probeCommand(probe: SshProbe, target?: SshTarget): string {
  switch (probe.kind) {
    case 'health':
      // Declared health file when the operator configured
      // one; otherwise an ordinary diagnostic that exists
      // on any Linux host. Never a synthetic test path.
      return target?.diagnostics?.healthFile
        ? `cat ${shellQuote(target.diagnostics.healthFile)}`
        : 'uptime';
    case 'log-tail': {
      if (!Number.isInteger(probe.lines) || probe.lines < 1 || probe.lines > 200) {
        throw new SshError(
          'unsupported_action',
          'log-tail lines must be an integer between 1 and 200',
        );
      }
      if (!target?.diagnostics?.logFile) {
        throw new SshError(
          'no_log_configured',
          'no log file is configured for this target; use a command probe such as journalctl instead',
        );
      }
      return `tail -n ${probe.lines} ${shellQuote(target.diagnostics.logFile)}`;
    }
    case 'command':
      // Authorization (read-only / exact-approved /
      // pre-approved) is decided by the probe handler
      // before this is called.
      return probe.command;
  }
}

/** Map a failed `ssh` invocation to a sanitized category.
 *  Exported for tests; never surfaces raw stderr. */
export function classifySshFailure(error: unknown): SshError {
  const failure = error as {
    code?: unknown;
    message?: unknown;
    stderr?: unknown;
    stdout?: unknown;
    killed?: unknown;
    signal?: unknown;
  };
  const stderr = typeof failure.stderr === 'string' ? failure.stderr : '';
  const message = typeof failure.message === 'string' ? failure.message : '';
  if (failure.killed === true || failure.signal === 'SIGTERM' || failure.signal === 'SIGKILL') {
    return new SshError('cancelled', 'remote execution was cancelled');
  }
  if (failure.code === 'ETIMEDOUT' || /timed out|timeout/i.test(message + stderr)) {
    return new SshError('timeout', 'remote execution timed out');
  }
  if (/host key verification failed|remote host identification has changed/i.test(stderr)) {
    return new SshError(
      'host_key_mismatch',
      'remote host key does not match the configured known_hosts; verify the host before changing trust data',
    );
  }
  if (
    /permission denied|authentication failed|all configured authentication methods failed/i.test(
      stderr,
    )
  ) {
    return new SshError('auth_failed', 'remote authentication failed for the configured identity');
  }
  if (/proxycommand|connect.*proxy|proxy.*failed/i.test(stderr)) {
    return new SshError(
      'gateway_failure',
      'the egress gateway tunnel failed before SSH could start',
    );
  }
  if (
    /connection refused|connection reset|network is unreachable|no route to host|connection timed out/i.test(
      stderr,
    )
  ) {
    return new SshError('gateway_failure', 'the gateway could not reach the remote host');
  }
  const exitCode = typeof failure.code === 'number' ? failure.code : undefined;
  if (exitCode !== undefined) {
    if (exitCode === 255) {
      return new SshError('gateway_failure', 'SSH transport failed before the remote command ran');
    }
    if (exitCode === 127 || /command not found|no such file or directory/i.test(stderr)) {
      return new SshError('remote_missing', 'the remote command or file was not found', exitCode);
    }
    return new SshError(
      'remote_nonzero',
      `remote command exited with status ${exitCode}`,
      exitCode,
    );
  }
  return new SshError('probe_failed', 'SSH execution failed');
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
    { mode: 0o400 },
  );
  let stdout: string;
  try {
    const result = await execFileAsync(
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
      { timeout: 30_000, maxBuffer: 256 * 1024 },
    );
    stdout = result.stdout;
  } catch (error) {
    throw classifySshFailure(error);
  }
  // Bound what enters the model and the session record;
  // truncation is explicit, never silent.
  if (stdout.length > MAX_SSH_OUTPUT_CHARS) {
    return `${stdout.slice(0, MAX_SSH_OUTPUT_CHARS)}\n[output truncated at ${MAX_SSH_OUTPUT_CHARS} characters]`;
  }
  return stdout;
}
