import { chmodSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSshTargets, renderSshConfig, resolveCredentialPath } from '../src/ssh/config.js';
import { probeCommand } from '../src/ssh/probe.js';

let root: string;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

function fixture(): { targetsFile: string; target: ReturnType<typeof loadSshTargets>[number] } {
  root = mkdtempSync(join(tmpdir(), 'argus-ssh-'));
  mkdirSync(join(root, 'creds'), { recursive: true });
  const key = join(root, 'creds', 'id_ed25519');
  const known = join(root, 'creds', 'known_hosts');
  writeFileSync(key, 'synthetic-key');
  writeFileSync(known, 'synthetic-host');
  chmodSync(key, 0o400);
  chmodSync(known, 0o400);
  const targetsFile = join(root, 'targets.json');
  writeFileSync(
    targetsFile,
    JSON.stringify({
      targets: [
        {
          alias: 'synthetic-1',
          host: 'synthetic-1.internal',
          address: '10.99.0.10',
          port: 2222,
          username: 'argus-probe',
          identityRef: 'creds/id_ed25519',
          knownHostsRef: 'creds/known_hosts',
        },
      ],
    }),
  );
  return { targetsFile, target: loadSshTargets(targetsFile)[0]! };
}

describe('SSH target declaration (09.0a)', () => {
  it('renders a hardened config with no forwarding or proxy paths', () => {
    const { target } = fixture();
    const config = renderSshConfig(target, { credentialRoot: root, configDir: root });
    expect(config).toContain('Host synthetic-1');
    // Trust metadata is keyed by alias, so strict checking
    // must look the host key up under the alias.
    expect(config).toContain('HostKeyAlias synthetic-1');
    expect(config).toContain('StrictHostKeyChecking yes');
    expect(config).toContain('ForwardAgent no');
    expect(config).toContain('ProxyCommand none');
    expect(config).toContain('IdentitiesOnly yes');
    expect(config).not.toContain('%h');
  });

  it('renders a ProxyCommand tunnel to the egress gateway when proxied (09.1a4)', () => {
    const { target } = fixture();
    const config = renderSshConfig(target, {
      credentialRoot: root,
      configDir: root,
      proxy: { host: 'pi-egress', port: 3128 },
    });
    expect(config).toContain(
      'ProxyCommand node /app/worker/dist/ssh-proxy.js pi-egress 3128 %h %p',
    );
    expect(config).not.toContain('ProxyCommand none');
    expect(config).toContain('ProxyJump none');
  });

  it('rejects credential refs escaping the root, symlinks, and loose modes', () => {
    fixture();
    expect(() => resolveCredentialPath(root, '../outside')).toThrow('escapes');
    expect(() => resolveCredentialPath(root, 'creds/missing')).toThrow('does not resolve');
    const loose = join(root, 'loose');
    writeFileSync(loose, 'x');
    chmodSync(loose, 0o644);
    expect(() => resolveCredentialPath(root, 'loose')).toThrow('mode must be 0400');
    const link = join(root, 'link');
    symlinkSync(join(root, 'creds', 'id_ed25519'), link);
    expect(() => resolveCredentialPath(root, 'link')).toThrow('symlink');
  });

  it('rejects invalid declarations and duplicate aliases', () => {
    root = mkdtempSync(join(tmpdir(), 'argus-ssh-'));
    const bad = join(root, 'bad.json');
    writeFileSync(bad, JSON.stringify({ targets: [{ alias: 'bad alias!', port: 99999 }] }));
    expect(() => loadSshTargets(bad)).toThrow('invalid SSH target declaration');
  });
});

describe('structured probes (09.0a)', () => {
  it('builds only enum commands with bounded line counts', () => {
    // No declared health/log file: health falls back to an
    // ordinary diagnostic, log-tail explains the missing
    // configuration (R.23) — never a synthetic fixture path.
    expect(probeCommand({ kind: 'health' })).toBe('uptime');
    expect(() => probeCommand({ kind: 'log-tail', lines: 20 })).toThrow(
      'no log file is configured',
    );
    expect(() => probeCommand({ kind: 'log-tail', lines: 0 })).toThrow('integer between');
    expect(() => probeCommand({ kind: 'log-tail', lines: 201 })).toThrow('integer between');
  });

  it('uses per-target diagnostic paths (09.1a3)', () => {
    const target = {
      alias: 'svc-1',
      diagnostics: { healthFile: '/var/lib/svc/health.txt', logFile: '/var/log/svc.log' },
    } as Parameters<typeof probeCommand>[1];
    expect(probeCommand({ kind: 'health' }, target)).toBe("cat '/var/lib/svc/health.txt'");
    expect(probeCommand({ kind: 'log-tail', lines: 5 }, target)).toBe(
      "tail -n 5 '/var/log/svc.log'",
    );
  });

  it('rejects unsafe diagnostic paths and multi-line approved commands', () => {
    const bad = join(tmpdir(), 'argus-ssh-bad.json');
    writeFileSync(
      bad,
      JSON.stringify({
        targets: [
          {
            alias: 'svc-1',
            host: 'h',
            address: '10.0.0.1',
            port: 22,
            username: 'probe',
            identityRef: 'k',
            knownHostsRef: 'kh',
            diagnostics: { healthFile: '/x; rm -rf /' },
          },
        ],
      }),
    );
    expect(() => loadSshTargets(bad)).toThrow('invalid SSH target declaration');
  });
});
