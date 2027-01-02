import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ToolGate, toolCallDigest, type ToolCall } from '../src/pi-extension/gate.js';

function fakeGrants(approvedDigests: readonly string[]) {
  const remaining = new Set(approvedDigests);
  return {
    consume(digest: string): boolean {
      if (!remaining.has(digest)) return false;
      remaining.delete(digest);
      return true;
    },
  };
}

describe('execution-point gate (04.6)', () => {
  it('auto-allows reviewed safe read tools without a grant', () => {
    const gate = new ToolGate(fakeGrants([]));
    expect(gate.evaluate({ toolCallId: '1', name: 'read', args: { path: '/x' } })).toEqual({
      verdict: 'allow',
      reason: 'safe-read',
    });
  });

  it('blocks a destructive effect without a grant', () => {
    const effects: string[] = [];
    const gate = new ToolGate(fakeGrants([]));
    const call: ToolCall = {
      toolCallId: '2',
      name: 'bash',
      args: { command: 'rm -rf /synthetic' },
    };
    const decision = gate.evaluate(call);
    expect(decision.verdict).toBe('deny');
    if (decision.verdict === 'allow') effects.push('DESTRUCTIVE');
    expect(effects).toEqual([]);
  });

  it('allows an approved action exactly once', () => {
    const call: ToolCall = { toolCallId: '3', name: 'edit', args: { path: '/x', content: 'new' } };
    const gate = new ToolGate(fakeGrants([toolCallDigest(call)]));
    expect(gate.evaluate(call)).toEqual({ verdict: 'allow', reason: 'grant' });
    expect(gate.evaluate(call).verdict).toBe('deny');
  });

  it('denies altered arguments against an existing grant', () => {
    const original: ToolCall = {
      toolCallId: '4',
      name: 'edit',
      args: { path: '/x', content: 'safe' },
    };
    const altered: ToolCall = {
      toolCallId: '4',
      name: 'edit',
      args: { path: '/x', content: 'evil' },
    };
    const gate = new ToolGate(fakeGrants([toolCallDigest(original)]));
    expect(gate.evaluate(altered).verdict).toBe('deny');
    expect(gate.evaluate(original).verdict).toBe('allow');
  });

  it('denies unknown extension tools and gates nested calls identically', () => {
    const gate = new ToolGate(fakeGrants([]));
    expect(gate.evaluate({ toolCallId: '5', name: 'mystery-ext-tool', args: {} }).verdict).toBe(
      'deny',
    );
    expect(
      gate.evaluate({ toolCallId: '6', name: 'bash', args: { command: 'id' }, nested: true }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
  });

  it('digest is key-order independent', () => {
    const a = toolCallDigest({ name: 'edit', args: { b: 1, a: 2 } });
    const b = toolCallDigest({ name: 'edit', args: { a: 2, b: 1 } });
    expect(a).toBe(b);
  });
});

describe('memory hooks (09.3)', () => {
  it('auto-allows reviewed pi-memory tools without a grant', () => {
    const gate = new ToolGate(fakeGrants([]));
    for (const name of [
      'memory_write',
      'memory_read',
      'memory_search',
      'memory_forget',
      'memory_restore',
      'scratchpad',
    ]) {
      expect(
        gate.evaluate({ toolCallId: '1', name, args: { target: 'long_term', content: 'x' } })
          .verdict,
      ).toBe('allow');
    }
  });

  it('still denies credential paths inside memory-hook arguments', () => {
    const gate = new ToolGate(fakeGrants([]));
    expect(
      gate.evaluate({
        toolCallId: '1',
        name: 'memory_write',
        args: { target: 'long_term', content: 'key at /run/certs/worker/worker.key' },
      }),
    ).toEqual({ verdict: 'deny', reason: 'credential-path' });
  });
});

describe('scoped read roots (09.1a4)', () => {
  const ROOTS = ['/Volumes/Projects/workspace', '/pi-profile/sessions', '/pi-profile/memory'];
  const scoped = () => new ToolGate(fakeGrants([]), { allowedRoots: ROOTS });

  it('routes out-of-root writes to approval instead of instant denial', () => {
    const gate = scoped();
    expect(
      gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command: 'touch /tmp/probe' } }),
    ).toEqual({ verdict: 'deny', reason: 'grant-invalid' });
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'write',
        args: { path: '/tmp/probe.txt', content: 'hi' },
      }),
    ).toEqual({ verdict: 'deny', reason: 'grant-invalid' });
  });

  it('denies parent-directory recursive searches over credential parents', () => {
    const gate = scoped();
    for (const args of [
      { command: 'grep -r secret /run' },
      { command: 'find / -name "*.key"' },
      { command: 'ls -R /ssh' },
      { command: 'grep -r . /' },
      { command: 'cat /etc/passwd' },
      { command: 'grep -r x /run/*' },
      { path: '/run' },
      { path: '/ssh' },
      { path: '/' },
      { path: '/app/worker/dist/main.js' },
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: args.path ? 'read' : 'bash', args })).toEqual({
        verdict: 'deny',
        reason: 'credential-path',
      });
    }
  });

  it('denies profile auth.json and models stores by basename, relative escapes, and home indirection', () => {
    const gate = scoped();
    for (const args of [
      { path: '/pi-profile/auth.json' },
      { path: '/pi-profile/models-store.json' },
      { path: '/pi-profile/models.json' },
      { path: 'auth.json' },
      { path: '../auth.json' },
      { path: '../../run/certs/worker/worker.key' },
      { path: '~/auth.json' },
      { command: 'cat $HOME/.pi/agent/auth.json' },
      { command: 'grep -r apiKey /pi-profile' },
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: args.path ? 'read' : 'bash', args })).toEqual({
        verdict: 'deny',
        reason: 'credential-path',
      });
    }
  });

  it('allows in-root reads and the SSH targets declaration', () => {
    const gate = scoped();
    expect(
      gate.evaluate({
        toolCallId: '1',
        name: 'read',
        args: { path: '/Volumes/Projects/workspace/argus-ops/README.md' },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    expect(
      gate.evaluate({
        toolCallId: '2',
        name: 'read',
        args: { path: '/pi-profile/sessions/x.jsonl' },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    expect(
      gate.evaluate({ toolCallId: '3', name: 'read', args: { path: '/ssh/targets.json' } }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
  });
});

describe('credential-path deny (04.9e7a)', () => {
  it('denies read of SSH private keys even for safe-read tools', () => {
    const gate = new ToolGate(fakeGrants([]));
    expect(
      gate.evaluate({
        toolCallId: '1',
        name: 'read',
        args: { path: '/home/owner/.ssh/id_ed25519' },
      }),
    ).toEqual({ verdict: 'deny', reason: 'credential-path' });
    expect(
      gate.evaluate({ toolCallId: '2', name: 'bash', args: { command: 'cat ~/.ssh/id_rsa' } }),
    ).toEqual({ verdict: 'deny', reason: 'credential-path' });
  });

  it('denies native credential, cert, fence and journal paths (09.1a4)', () => {
    const gate = new ToolGate(fakeGrants([]));
    for (const args of [
      { path: '/ssh/keys/synthetic' },
      { path: '/run/certs/worker/worker.key' },
      { command: 'cat /run/certs/relay-exec/relay-exec.key' },
      { path: '/pi-fence/lease' },
      { path: '/pi-journal/journal.jsonl' },
      { path: '/var/lib/argus/fence/lease' },
      { command: 'env | grep ARGUS_TOOL_GATE_TOKEN' },
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: args.path ? 'read' : 'bash', args })).toEqual({
        verdict: 'deny',
        reason: 'credential-path',
      });
    }
    // The targets declaration is safe metadata (no secrets).
    expect(
      gate.evaluate({ toolCallId: 'y', name: 'read', args: { path: '/ssh/targets.json' } }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
  });

  it('denies dot-segment, double-slash and dotdot aliases of credential roots (09.1a4)', () => {
    const gate = new ToolGate(fakeGrants([]));
    for (const args of [
      { path: '/run/./certs/worker/worker.key' },
      { path: '/ssh/./keys/synthetic' },
      { path: '/run/certs//worker/worker.key' },
      { path: '/run/certs/../certs/worker/worker.key' },
      { path: '/ssh/keys/../keys/synthetic' },
      { path: '/proc/self/environ' },
      { path: '/proc/1/cmdline' },
      { command: 'cat /run/./certs/worker/worker.key' },
      { command: 'cat /ssh/./keys/synthetic' },
      { command: 'cat /proc/self/environ' },
      { command: 'env' },
      { command: 'printenv' },
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: args.path ? 'read' : 'bash', args })).toEqual({
        verdict: 'deny',
        reason: 'credential-path',
      });
    }
    // Canonical forms of the allowed declaration stay allowed.
    expect(
      gate.evaluate({ toolCallId: 'y', name: 'read', args: { path: '//ssh//targets.json' } }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    expect(
      gate.evaluate({ toolCallId: 'z', name: 'read', args: { path: '/workspace//file.txt' } }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
  });

  it('denies a symlink that resolves into a denied root (09.1a4)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'argus-gate-symlink-'));
    try {
      mkdirSync(join(dir, 'safe'), { recursive: true });
      symlinkSync('/proc', join(dir, 'safe', 'escape'));
      const gate = new ToolGate(fakeGrants([]));
      expect(
        gate.evaluate({
          toolCallId: 's',
          name: 'read',
          args: { path: join(dir, 'safe', 'escape', 'self', 'environ') },
        }),
      ).toEqual({ verdict: 'deny', reason: 'credential-path' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('still allows ordinary safe reads', () => {
    const gate = new ToolGate(fakeGrants([]));
    expect(
      gate.evaluate({ toolCallId: '1', name: 'read', args: { path: '/synthetic/file.txt' } }),
    ).toEqual({
      verdict: 'allow',
      reason: 'safe-read',
    });
  });
});

describe('ssh-diagnostic remote command scoping', () => {
  it('allows an approved remote path outside worker roots', () => {
    const gate = new ToolGate(fakeGrants([]), { allowedRoots: ['/Volumes/Projects/workspace'] });
    expect(
      gate.evaluate({
        toolCallId: 'ssh-1',
        name: 'ssh-diagnostic',
        args: {
          alias: 'synthetic-host',
          probe: 'command',
          command: 'cat /srv/synthetic/health.txt',
        },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
  });

  it('still denies secret-bearing remote commands', () => {
    const gate = new ToolGate(fakeGrants([]), { allowedRoots: ['/Volumes/Projects/workspace'] });
    expect(
      gate.evaluate({
        toolCallId: 'ssh-2',
        name: 'ssh-diagnostic',
        args: { alias: 'synthetic-host', probe: 'command', command: 'cat ~/.ssh/id_rsa' },
      }).verdict,
    ).toBe('deny');
  });
});

describe('read-only Bash diagnostics (R.16)', () => {
  const ROOTS = ['/Volumes/Projects/workspace', '/var/lib/argus/home/pi-agent', '/pi-profile/git'];
  const scoped = () => new ToolGate(fakeGrants([]), { allowedRoots: ROOTS });

  it('auto-allows whoami and other simple read-only diagnostics', () => {
    const gate = scoped();
    for (const command of [
      'whoami',
      'id',
      'pwd',
      'hostname',
      'uname -a',
      'date',
      'uptime',
      'df -h',
      'free -h',
      'ls -la /Volumes/Projects/workspace',
      'cat /Volumes/Projects/workspace/README.md',
      'grep -r pattern /Volumes/Projects/workspace/argus-ops/README.md',
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command } })).toEqual({
        verdict: 'allow',
        reason: 'safe-read',
      });
    }
  });

  it('does not auto-allow composed, mutating or out-of-scope Bash', () => {
    const gate = scoped();
    for (const command of [
      'whoami; rm -rf /',
      'whoami && rm -rf /',
      'whoami && curl https://example.invalid',
      'whoami | rm -rf /',
      'whoami > /tmp/out',
      'whoami | $(id)',
      'cat /etc/passwd',
      'ls /run/certs',
      'rm -rf /Volumes/Projects/workspace/x',
      'curl https://example.invalid',
      'python3 -c print(1)',
      'env',
      'cat /Volumes/Projects/workspace/.env',
      'cat ../.env',
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command } }).verdict).toBe(
        'deny',
      );
    }
  });

  it('allows reviewed Pi-hole skill reads, including private --env-file, not mutations', () => {
    const gate = scoped();
    const script =
      '/var/lib/argus/home/pi-agent/git/forgejo.home.arpa/rinchik/homelab-skills/skills/pihole/scripts/pihole.py';
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'bash',
        args: { command: `python3 ${script} queries --length 100` },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'bash',
        args: {
          command: `python3 ${script} queries --length 100 --env-file /Volumes/Projects/workspace/.env`,
        },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    for (const command of [
      `python3 ${script} blocking-set disable --yes --confirm ok`,
      `python3 ${script} gravity`,
      `python3 ${script} queries --env-file /run/certs/x`,
      `python3 ${script} queries --base-url https://example.invalid`,
      `python3 /tmp/pihole.py queries`,
      `python3 /var/lib/argus/home/pi-agent/skills/other/scripts/tool.py queries`,
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command } }).verdict).toBe(
        'deny',
      );
    }
  });

  it('auto-allows cd && skill-script chains and echo, not other composition', () => {
    const gate = scoped();
    const skill =
      '/var/lib/argus/home/pi-agent/git/forgejo.home.arpa/rinchik/homelab-skills/skills/pihole';
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'bash',
        args: { command: `cd ${skill} && python3 scripts/pihole.py queries --length 100` },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    expect(
      gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command: 'echo hello' } }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    for (const command of [
      `cd /run && whoami`,
      `cd ${skill} && python3 scripts/pihole.py gravity`,
      `cd ${skill} && python3 scripts/pihole.py queries | rm -rf /`,
      `cd ${skill} && cd /tmp && whoami`,
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command } }).verdict).toBe(
        'deny',
      );
    }
  });

  it('does not auto-allow jq: the deployed worker has no jq, so every jq form needs a grant', () => {
    const gate = scoped();
    const skill =
      '/var/lib/argus/home/pi-agent/git/forgejo.home.arpa/rinchik/homelab-skills/skills/pihole';
    const base = `cd ${skill} && python3 scripts/pihole.py queries --length 10 --status GRAVITY`;
    // Piped, non-piped, file-input and env-dumping jq forms all
    // fall through to the exact-grant check (no grant here).
    for (const command of [
      `${base} | jq -r '.queries[] | .domain'`,
      `${base} | jq -c .`,
      `jq . /etc/passwd`,
      `jq . somefile`,
      `jq -n env`,
      `${base} | jq -f /etc/passwd`,
      `${base} | jq '.queries[$x]'`,
      `${base} | jq -r '.queries[]' | rm -rf /`,
    ]) {
      const decision = gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command } });
      expect(decision.verdict).toBe('deny');
      // Path-based forms hit the credential hard denial; the
      // rest fall through to the exact-grant check.
      expect(['grant-invalid', 'credential-path']).toContain(
        decision.verdict === 'deny' ? decision.reason : '',
      );
    }
    // Bounded pipe filters on reviewed skill output still work
    // without jq: the skill's own output is the bounded source.
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'bash',
        args: { command: `${base} | head -c 4000` },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    // A one-use grant for the exact jq digest still permits it.
    const granted = new ToolGate(
      {
        consume: (digest) => digest === toolCallDigest({ name: 'bash', args: { command: `jq .` } }),
      },
      { allowedRoots: ROOTS },
    );
    expect(granted.evaluate({ toolCallId: 'x', name: 'bash', args: { command: 'jq .' } })).toEqual({
      verdict: 'allow',
      reason: 'grant',
    });
  });

  it('denies direct model reads of .env but allows samples and skill files', () => {
    const gate = scoped();
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'read',
        args: { path: '/Volumes/Projects/workspace/.env' },
      }),
    ).toEqual({ verdict: 'deny', reason: 'credential-path' });
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'read',
        args: {
          path: '/var/lib/argus/home/pi-agent/git/forgejo.home.arpa/rinchik/homelab-skills/skills/pihole/SKILL.md',
        },
      }),
    ).toEqual({ verdict: 'allow', reason: 'safe-read' });
    expect(
      gate.evaluate({
        toolCallId: 'x',
        name: 'read',
        args: {
          path: '/var/lib/argus/home/pi-agent/git/forgejo.home.arpa/rinchik/homelab-skills/skills/pihole/.env.sample',
        },
      }).verdict,
    ).toBe('allow');
  });
});

describe('getent and ping diagnostics (R.16)', () => {
  it('auto-allows bounded getent/ping probes only', () => {
    const gate = new ToolGate(fakeGrants([]), {
      allowedRoots: [
        '/Volumes/Projects/workspace',
        '/var/lib/argus/home/pi-agent',
        '/pi-profile/git',
      ],
    });
    for (const command of [
      'getent hosts pihole.home.arpa',
      'ping -c1 -W2 192.168.0.130',
      'ping -c 3 -W 5 example.invalid',
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command } }).verdict).toBe(
        'allow',
      );
    }
    for (const command of [
      'getent passwd root',
      'ping -c99 host',
      'ping -f host',
      'ping host -c1 extra',
    ]) {
      expect(gate.evaluate({ toolCallId: 'x', name: 'bash', args: { command } }).verdict).toBe(
        'deny',
      );
    }
  });
});
