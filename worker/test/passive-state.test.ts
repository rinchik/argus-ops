import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PiRpcProcess } from '../src/pi-rpc.js';

const FAKE_PI = fileURLToPath(new URL('./fixtures/fake-pi.mjs', import.meta.url));

let dir: string;
let proc: PiRpcProcess | undefined;

afterEach(() => {
  proc?.stop();
  delete process.env.FAKE_PI_LOG;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('passive state reads (A -> B -> A polling)', () => {
  it('answers get_state/get_session_stats for inactive sessions without switching Pi', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-passive-'));
    const sessionDir = join(dir, 'sessions');
    mkdirSync(sessionDir, { recursive: true });
    const writeSession = (id: string, modelId: string): void => {
      writeFileSync(
        join(sessionDir, `${id}.jsonl`),
        JSON.stringify({ type: 'session', id, cwd: dir }) +
          '\n' +
          JSON.stringify({
            id: 'e1',
            parentId: null,
            type: 'model_change',
            provider: 'synthetic-local',
            modelId,
          }) +
          '\n' +
          JSON.stringify({
            id: 'e2',
            parentId: 'e1',
            type: 'message',
            message: { role: 'user', content: 'hello' },
          }) +
          '\n',
      );
    };
    writeSession('session-a', 'local-a');
    writeSession('session-b', 'local-b');
    const logFile = join(dir, 'commands.jsonl');
    process.env.FAKE_PI_LOG = logFile;
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir,
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    await proc.ensureReady(5_000);
    // Active session is the fixture's synthetic-session-1.
    const active = (await proc.sessionCommand!('synthetic-session-1', { type: 'get_state' })) as {
      sessionId?: string;
    };
    expect(active.sessionId).toBe('synthetic-session-1');

    const a = (await proc.sessionCommand!('session-a', { type: 'get_state' })) as {
      passive?: boolean;
      model?: { id?: string };
    };
    expect(a).toMatchObject({ passive: true, model: { id: 'local-a' } });
    const bStats = (await proc.sessionCommand!('session-b', {
      type: 'get_session_stats',
    })) as { passive?: boolean; messageCount?: number; contextUsage?: unknown };
    expect(bStats).toMatchObject({ passive: true, messageCount: 1 });
    expect(bStats).not.toHaveProperty('contextUsage');
    const aAgain = (await proc.sessionCommand!('session-a', { type: 'get_state' })) as {
      passive?: boolean;
    };
    expect(aAgain.passive).toBe(true);
    await expect(proc.sessionCommand!('no-such-session', { type: 'get_state' })).rejects.toThrow(
      'requested session not found',
    );
    await expect(
      proc.sessionCommand!('no-such-session', { type: 'get_session_stats' }),
    ).rejects.toThrow('requested session not found');

    const commands = readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type: string });
    expect(commands.filter((c) => c.type === 'switch_session')).toHaveLength(0);
    // The active session's own reads still go live to Pi.
    expect(commands.filter((c) => c.type === 'get_state').length).toBeGreaterThan(0);
  });

  it('answers get_commands passively for same-cwd inactive sessions, rejects others', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-passive-commands-'));
    const sessionDir = join(dir, 'sessions');
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      join(sessionDir, 'synthetic-session-1.jsonl'),
      JSON.stringify({ type: 'session', id: 'synthetic-session-1', cwd: dir }) + '\n',
    );
    writeFileSync(
      join(sessionDir, 'same-cwd.jsonl'),
      JSON.stringify({ type: 'session', id: 'same-cwd', cwd: dir }) + '\n',
    );
    writeFileSync(
      join(sessionDir, 'other-cwd.jsonl'),
      JSON.stringify({ type: 'session', id: 'other-cwd', cwd: join(dir, 'elsewhere') }) + '\n',
    );
    const logFile = join(dir, 'commands.jsonl');
    process.env.FAKE_PI_LOG = logFile;
    proc = new PiRpcProcess({
      piExecutable: process.execPath,
      argsPrefix: [FAKE_PI],
      agentDir: join(dir, 'agent'),
      sessionDir,
      cwd: dir,
      homeDir: join(dir, 'home'),
    });
    await proc.ensureReady(5_000);
    const live = (await proc.sessionCommand!('synthetic-session-1', {
      type: 'get_commands',
    })) as { commands?: { name: string }[] };
    expect(live.commands?.[0]?.name).toBe('synthetic');
    const cached = (await proc.sessionCommand!('same-cwd', { type: 'get_commands' })) as {
      commands?: { name: string }[];
    };
    expect(cached.commands?.[0]?.name).toBe('synthetic');
    await expect(proc.sessionCommand!('other-cwd', { type: 'get_commands' })).rejects.toThrow(
      'commands unavailable for inactive session',
    );
    const commands = readFileSync(logFile, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { type: string });
    expect(commands.filter((c) => c.type === 'switch_session')).toHaveLength(0);
    expect(commands.filter((c) => c.type === 'get_commands')).toHaveLength(1);
  });
});
