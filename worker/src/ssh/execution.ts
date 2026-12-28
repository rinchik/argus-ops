import { loadSshTargets } from './config.js';
import { runSshProbe, type SshProbe } from './probe.js';

/**
 * Worker-side ssh_probe execution (09.0b). Targets are
 * reloaded from the declaration file on every call and
 * the probe kind/lines are validated again here, so a
 * relay or bridge payload can never widen the action.
 */
export interface SshProbeExecution {
  readonly targetsFile: string;
  readonly credentialRoot: string;
  /** Egress gateway host:port for ProxyCommand tunnels. */
  readonly proxy?: { readonly host: string; readonly port: number };
  /** Test seam; defaults to the real OpenSSH runner. */
  readonly runner?: typeof runSshProbe;
}

export function createSshProbeHandler(options: SshProbeExecution) {
  return async (request: {
    alias: string;
    probe: 'health' | 'log-tail' | 'command';
    lines?: number;
    command?: string;
  }): Promise<{ output: string }> => {
    const target = loadSshTargets(options.targetsFile).find(
      (candidate) => candidate.alias === request.alias,
    );
    if (!target) throw new Error(`unknown SSH alias ${request.alias}`);
    let probe: SshProbe;
    if (request.probe === 'health') {
      probe = { kind: 'health' };
    } else if (request.probe === 'log-tail') {
      probe = { kind: 'log-tail', lines: request.lines ?? 20 };
    } else {
      // Exact-approved commands only: byte-identical to a
      // declaration entry; anything else is denied before
      // any SSH contact.
      if (!request.command || !target.approvedCommands?.includes(request.command)) {
        throw new Error('remote command is not in the approved list for this target');
      }
      probe = { kind: 'command', command: request.command };
    }
    const runner = options.runner ?? runSshProbe;
    return {
      output: await runner(target, probe, {
        credentialRoot: options.credentialRoot,
        proxy: options.proxy,
      }),
    };
  };
}
