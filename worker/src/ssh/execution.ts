import { loadSshTargets } from './config.js';
import { isReadOnlyRemoteCommand } from './classify.js';
import { SshError } from './errors.js';
import { runSshProbe, type SshProbe } from './probe.js';

/**
 * Worker-side ssh_probe execution (09.0b, R.23). Targets are
 * reloaded from the declaration file on every call and the
 * probe kind/lines are validated again here, so a relay or
 * bridge payload can never widen the action. Command probes
 * run directly only when read-only-classified or byte-identical
 * to an operator-approved declaration entry; anything else
 * requires `preApproved`, which the pi-rpc gate sets after a
 * one-use exact-action grant (or the execution server sets
 * after an approved diagnostics request).
 */
export interface SshProbeExecution {
  readonly targetsFile: string;
  readonly credentialRoot: string;
  /** Egress gateway host:port for ProxyCommand tunnels. */
  readonly proxy?: { readonly host: string; readonly port: number };
  /** Test seam; defaults to the real OpenSSH runner. */
  readonly runner?: typeof runSshProbe;
}

export type SshProbeRequest = {
  alias: string;
  probe: 'health' | 'log-tail' | 'command' | 'list';
  lines?: number;
  command?: string;
  /** Set only after an exact-action approval (gate grant or
   *  approved diagnostics dispatch) for this exact request. */
  preApproved?: boolean;
};

export function createSshProbeHandler(options: SshProbeExecution) {
  return async (request: SshProbeRequest): Promise<{ output: string }> => {
    const targets = loadSshTargets(options.targetsFile);
    if (request.probe === 'list') {
      // Discovery for the model: aliases and their configured
      // user/host only — never identity or known-hosts paths.
      return {
        output: JSON.stringify(
          targets.map((target) => ({
            alias: target.alias,
            host: target.address,
            port: target.port,
            username: target.username,
            healthFile: target.diagnostics?.healthFile ?? null,
            logFile: target.diagnostics?.logFile ?? null,
            approvedCommands: target.approvedCommands ?? [],
          })),
        ),
      };
    }
    const target = targets.find((candidate) => candidate.alias === request.alias);
    if (!target) throw new SshError('unknown_alias', `unknown SSH alias ${request.alias}`);
    let probe: SshProbe;
    if (request.probe === 'health') {
      probe = { kind: 'health' };
    } else if (request.probe === 'log-tail') {
      if (!target.diagnostics?.logFile) {
        throw new SshError(
          'no_log_configured',
          'no log file is configured for this target; use a command probe such as journalctl instead',
        );
      }
      probe = { kind: 'log-tail', lines: request.lines ?? 20 };
    } else if (request.probe === 'command') {
      if (!request.command || request.command.length < 1 || request.command.length > 500) {
        throw new SshError(
          'unsupported_action',
          'command probe requires a command of 1-500 characters',
        );
      }
      if (
        !request.preApproved &&
        !isReadOnlyRemoteCommand(request.command) &&
        !target.approvedCommands?.includes(request.command)
      ) {
        throw new SshError(
          'approval_required',
          'this remote command needs exact-action approval before it runs',
        );
      }
      probe = { kind: 'command', command: request.command };
    } else {
      throw new SshError('unsupported_action', `unsupported SSH probe ${request.probe}`);
    }
    const runner = options.runner ?? runSshProbe;
    try {
      return {
        output: await runner(target, probe, {
          credentialRoot: options.credentialRoot,
          proxy: options.proxy,
        }),
      };
    } catch (error) {
      // A configured-health-file or log-file absence is a
      // specific explanation, not a transport failure.
      if (error instanceof SshError) throw error;
      throw new SshError('probe_failed', 'SSH execution failed');
    }
  };
}
