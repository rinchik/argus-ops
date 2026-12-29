import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TerminalManager } from '../src/terminal.js';

let dir: string;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('TerminalManager lease (06.3)', () => {
  it('opens only with recent auth inside roots and kills children on close', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-'));
    const manager = new TerminalManager({ roots: [dir], authenticatedRecently: true });
    expect(() => manager.open('t-1', '/etc')).toThrow(/outside allowed roots/);
    manager.open('t-1', dir);
    manager.input('t-1', 'echo hi\n');
    expect(manager.active()).toEqual(['t-1']);
    expect(manager.close('t-1')).toBe(true);
    expect(manager.active()).toEqual([]);
    expect(() => manager.input('t-1', 'x')).toThrow(/not open/);
  });

  it('runs the shell under a real PTY: echo and window size are terminal semantics', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-pty-'));
    const manager = new TerminalManager({ roots: [dir], authenticatedRecently: true });
    manager.open('t-pty', dir);
    manager.resize('t-pty', 100, 30);
    manager.input('t-pty', 'stty size\n');
    let text = '';
    for (let i = 0; i < 40 && !text.includes('30 100'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      text = manager
        .output('t-pty')
        .events.map((e) => (e.type === 'output' ? e.data : ''))
        .join('');
    }
    expect(text).toContain('30 100');
    manager.close('t-pty');
  });

  it('rejects unauthenticated sessions and enforces byte bounds', () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-'));
    const unauth = new TerminalManager({ roots: [dir], authenticatedRecently: false });
    expect(() => unauth.open('t-2', dir)).toThrow(/recent authentication/);
    const bounded = new TerminalManager({ roots: [dir], authenticatedRecently: true, maxBytes: 4 });
    bounded.open('t-3', dir);
    expect(() => bounded.input('t-3', '12345')).toThrow(/byte bound/);
    bounded.close('t-3');
  });
});
