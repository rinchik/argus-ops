import { loadSshTargets } from './ssh/config.js';
import { runSshProbe, type SshProbe } from './ssh/probe.js';

/**
 * Synthetic SSH smoke entry (09.0a). Usage:
 *   node dist/ssh-cli.js probe --targets <file> --root <dir>
 *     --alias <alias> --probe health [--lines N]
 * Runs only structured read-only probes; anything else
 * is rejected. Exit non-zero on any failure.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] !== 'probe') throw new Error('usage: ssh-cli probe ...');
  const flag = (name: string): string | undefined => {
    const index = args.indexOf(name);
    return index === -1 ? undefined : args[index + 1];
  };
  const targetsFile = flag('--targets');
  const root = flag('--root');
  const alias = flag('--alias');
  const probeKind = flag('--probe');
  if (!targetsFile || !root || !alias || !probeKind) throw new Error('missing required flags');
  const target = loadSshTargets(targetsFile).find((candidate) => candidate.alias === alias);
  if (!target) throw new Error(`unknown SSH alias ${alias}`);
  let probe: SshProbe;
  if (probeKind === 'health') {
    probe = { kind: 'health' };
  } else if (probeKind === 'log-tail') {
    probe = { kind: 'log-tail', lines: Number(flag('--lines') ?? '20') };
  } else {
    throw new Error(`unsupported probe ${probeKind}`);
  }
  const proxyRaw = flag('--proxy');
  let proxy: { host: string; port: number } | undefined;
  if (proxyRaw) {
    const separator = proxyRaw.lastIndexOf(':');
    const port = Number(proxyRaw.slice(separator + 1));
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid --proxy');
    proxy = { host: proxyRaw.slice(0, separator), port };
  }
  const output = await runSshProbe(target, probe, { credentialRoot: root, proxy });
  process.stdout.write(output);
}

main().catch((error: unknown) => {
  process.stderr.write(`ssh-cli: ${error instanceof Error ? error.message : 'failed'}\n`);
  process.exit(1);
});
