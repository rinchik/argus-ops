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

  it('resize injects no bytes into a half-typed line and reports real dimensions', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-resize-'));
    const manager = new TerminalManager({ roots: [dir], authenticatedRecently: true });
    manager.open('t-half', dir);
    // Half-typed line, no newline: a stdin-injected `stty ...\n`
    // would submit and corrupt this line.
    manager.input('t-half', 'echo half-typed');
    manager.resize('t-half', 120, 40);
    manager.input('t-half', ' OK\n');
    manager.input('t-half', 'stty size\n');
    let text = '';
    for (let i = 0; i < 60 && !text.includes('40 120'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      text = manager
        .output('t-half')
        .events.map((e) => (e.type === 'output' ? e.data : ''))
        .join('');
    }
    expect(text).toContain('half-typed OK');
    expect(text).not.toContain('stty rows');
    expect(text).toContain('40 120');
    // Cursor-based read: replaying from an earlier offset returns
    // only new output (reconnect-safe).
    const first = manager.output('t-half');
    const resumed = manager.output('t-half', first.nextOffset);
    expect(resumed.events).toEqual([]);
    manager.close('t-half');
  });

  it('resize does not feed a foreground stdin reader', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-reader-'));
    const manager = new TerminalManager({ roots: [dir], authenticatedRecently: true });
    manager.open('t-cat', dir);
    manager.input('t-cat', 'cat\n');
    await new Promise((resolve) => setTimeout(resolve, 300));
    manager.resize('t-cat', 90, 25);
    manager.input('t-cat', 'reader-marker\n');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const text = manager
      .output('t-cat')
      .events.map((e) => (e.type === 'output' ? e.data : ''))
      .join('');
    expect(text).toContain('reader-marker');
    expect(text).not.toContain('stty rows');
    manager.input('t-cat', 'exit\n');
    manager.close('t-cat');
  });

  it('reports the shell exit status and reopens the same id after exit', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-exit-'));
    const manager = new TerminalManager({ roots: [dir], authenticatedRecently: true });
    manager.open('t-exit', dir);
    manager.input('t-exit', 'exit 3\n');
    let result = manager.output('t-exit');
    for (let i = 0; i < 60 && !result.exited; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      result = manager.output('t-exit');
    }
    expect(result.exited).toBe(true);
    expect(result.events.at(-1)).toEqual({ type: 'exit', exitCode: 3 });
    // Reopen: the stale exited record must not block or be
    // deleted from under the replacement by its cleanup timer.
    manager.open('t-exit', dir);
    expect(manager.active()).toEqual(['t-exit']);
    manager.input('t-exit', 'echo reopened\n');
    let text = '';
    for (let i = 0; i < 40 && !text.includes('reopened'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      text = manager
        .output('t-exit')
        .events.map((e) => (e.type === 'output' ? e.data : ''))
        .join('');
    }
    expect(text).toContain('reopened');
    manager.close('t-exit');
  });

  it('delivers large output without truncation (short-write safe forwarding)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'argus-terminal-large-'));
    const manager = new TerminalManager({ roots: [dir], authenticatedRecently: true });
    manager.open('t-large', dir);
    manager.input('t-large', 'head -c 120000 /dev/zero | tr "\\0" x\n');
    let text = '';
    for (let i = 0; i < 100 && !text.includes('x'.repeat(120000)); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      text = manager
        .output('t-large')
        .events.map((e) => (e.type === 'output' ? e.data : ''))
        .join('');
    }
    expect(text).toContain('x'.repeat(120000));
    manager.close('t-large');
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
