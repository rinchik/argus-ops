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
  /** Test seam; defaults to the real OpenSSH runner. */
  readonly runner?: typeof runSshProbe;
}

export function createSshProbeHandler(options: SshProbeExecution) {
  return async (request: {
    alias: string;
    probe: 'health' | 'log-tail';
    lines?: number;
  }): Promise<{ output: string }> => {
    const target = loadSshTargets(options.targetsFile).find(
      (candidate) => candidate.alias === request.alias,
    );
    if (!target) throw new Error(`unknown SSH alias ${request.alias}`);
    const probe: SshProbe =
      request.probe === 'health'
        ? { kind: 'health' }
        : { kind: 'log-tail', lines: request.lines ?? 20 };
    const runner = options.runner ?? runSshProbe;
    return { output: await runner(target, probe, { credentialRoot: options.credentialRoot }) };
  };
}
