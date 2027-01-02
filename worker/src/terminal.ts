import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sep } from 'node:path';

/**
 * Manual container terminal (task 06.3). Operator-only,
 * never model-callable. Each session is a lease: recent
 * authentication flag, cwd inside an allowed root, byte/
 * rate/duration bounds. The shell runs under a real PTY
 * allocated by the reviewed `pty/terminal-pty.py` bridge
 * (no node-pty dependency): line discipline, echo, job
 * control and window size are genuine terminal semantics.
 * Resize travels on a separate control fd — never as
 * keystrokes in the shell's input stream. Child processes
 * are killed on close and on lease expiry — no orphans.
 */

/** Reviewed PTY bridge, resolved from both `src/` (vitest)
 *  and `dist/` (production) layouts: `../pty/terminal-pty.py`. */
const PTY_HELPER = join(dirname(fileURLToPath(import.meta.url)), '..', 'pty', 'terminal-pty.py');

function ptyHelperAvailable(): boolean {
  return existsSync(PTY_HELPER) && existsSync('/usr/bin/python3');
}
export interface TerminalLeaseOptions {
  readonly roots: readonly string[];
  readonly maxBytes?: number;
  readonly maxDurationMs?: number;
  readonly authenticatedRecently: boolean;
}

export class TerminalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TerminalError';
  }
}

interface OutputChunk {
  data: string;
  offset: number;
}
interface Session {
  readonly child: ChildProcess;
  bytes: number;
  readonly expiresAt: number;
  timer: ReturnType<typeof setTimeout>;
  chunks: OutputChunk[];
  nextOffset: number;
  exitCode: number | null;
  cols: number;
  rows: number;
}

export class TerminalManager {
  private sessions = new Map<string, Session>();

  constructor(private readonly options: TerminalLeaseOptions) {}

  open(id: string, cwd: string): void {
    if (!this.options.authenticatedRecently)
      throw new TerminalError('recent authentication required');
    const existing = this.sessions.get(id);
    if (existing && existing.exitCode !== null) {
      // An exited session is retained briefly for output/exit
      // replay; reopening the id supersedes that stale record.
      clearTimeout(existing.timer);
      this.sessions.delete(id);
    } else if (existing) {
      throw new TerminalError('terminal already open');
    }
    const canonical = existsSync(cwd) ? realpathSync(cwd) : null;
    if (!canonical) throw new TerminalError('cwd does not exist');
    const inside = this.options.roots.some((root) => {
      const rootCanonical = existsSync(root) ? realpathSync(root) : root;
      return canonical === rootCanonical || canonical.startsWith(rootCanonical + sep);
    });
    if (!inside) throw new TerminalError('cwd outside allowed roots');
    // Prefer bash (real line editing: End/Home/arrows bind
    // properly); dash prints raw escape sequences for keys
    // it does not bind (P.3c). The bridge allocates the PTY
    // out-of-band; fd 3 is its control channel (RESIZE).
    const shell = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
    const child = spawn('python3', [PTY_HELPER, shell], {
      cwd: canonical,
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
      env: { ...process.env, TERM: 'xterm-256color' },
    });
    const maxDurationMs = this.options.maxDurationMs ?? 15 * 60 * 1000;
    const session: Session = {
      child,
      bytes: 0,
      expiresAt: Date.now() + maxDurationMs,
      timer: setTimeout(() => undefined, 0),
      chunks: [],
      nextOffset: 0,
      exitCode: null,
      cols: 80,
      rows: 24,
    };
    // Identity-guarded: a stale expiry must never close a
    // replacement session that reused the id.
    session.timer = setTimeout(() => {
      if (this.sessions.get(id) === session) this.close(id);
    }, maxDurationMs);
    session.timer.unref?.();
    const record = (data: Buffer): void => {
      const text = data.toString('utf8');
      session.chunks.push({ data: text, offset: session.nextOffset });
      session.nextOffset += text.length;
      while (session.chunks.length > 200) session.chunks.shift();
    };
    // PTY bridge stderr carries only helper diagnostics.
    child.on('error', () => {
      // Spawn failure (missing python3/helper): mark exited so
      // output()/resize report failure instead of hanging.
      session.exitCode = session.exitCode ?? -1;
    });
    child.stdout?.on('data', record);
    child.on('exit', (code) => {
      session.exitCode = code ?? -1;
      clearTimeout(session.timer);
      // Keep the session briefly so output/exit can be read after exit;
      // the identity guard prevents this stale timer from deleting a
      // replacement session that reused the id.
      session.timer = setTimeout(() => {
        if (this.sessions.get(id) === session) this.sessions.delete(id);
      }, 60_000);
      session.timer.unref?.();
    });
    this.sessions.set(id, session);
  }

  output(
    id: string,
    after = 0,
  ): {
    events: Array<
      { type: 'output'; data: string; offset: number } | { type: 'exit'; exitCode: number }
    >;
    nextOffset: number;
    exited: boolean;
  } {
    const session = this.sessions.get(id);
    if (!session) return { events: [], nextOffset: after, exited: true };
    const events: Array<
      { type: 'output'; data: string; offset: number } | { type: 'exit'; exitCode: number }
    > = session.chunks
      .filter((chunk) => chunk.offset + chunk.data.length > after)
      .map((chunk) => ({ type: 'output' as const, data: chunk.data, offset: chunk.offset }));
    if (session.exitCode !== null) {
      events.push({ type: 'exit' as const, exitCode: session.exitCode });
    }
    return { events, nextOffset: session.nextOffset, exited: session.exitCode !== null };
  }

  input(id: string, data: string): void {
    const session = this.sessions.get(id);
    if (!session) throw new TerminalError('terminal not open');
    if (Date.now() > session.expiresAt) {
      if (this.sessions.get(id) === session) this.close(id);
      throw new TerminalError('lease expired');
    }
    if (session.bytes + data.length > (this.options.maxBytes ?? 1_000_000)) {
      throw new TerminalError('byte bound exceeded');
    }
    session.bytes += data.length;
    session.child.stdin?.write(data);
  }

  /** Set the PTY window size out-of-band: the ioctl lands on
   *  the PTY master via the bridge's control fd (fd 3) and the
   *  foreground process group receives SIGWINCH. No byte is
   *  written to the shell's input stream, so a half-typed
   *  line or a foreground stdin reader can never receive the
   *  resize. Throws 'unsupported' when the bridge is absent
   *  rather than falling back to injected keystrokes. */
  resize(id: string, cols: number, rows: number): void {
    const session = this.sessions.get(id);
    if (!session) throw new TerminalError('terminal not open');
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 10 || rows < 3) {
      throw new TerminalError('invalid terminal size');
    }
    if (session.cols === cols && session.rows === rows) return;
    if (!ptyHelperAvailable()) throw new TerminalError('terminal resize unsupported');
    const control = session.child.stdio[3] as unknown as NodeJS.WriteStream | null;
    if (!control || session.exitCode !== null) {
      throw new TerminalError('terminal resize unsupported');
    }
    session.cols = cols;
    session.rows = rows;
    control.write(`RESIZE ${cols} ${rows}\n`);
  }

  close(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    clearTimeout(session.timer);
    session.child.kill('SIGTERM');
    this.sessions.delete(id);
    return true;
  }

  active(): readonly string[] {
    return [...this.sessions.keys()];
  }
}
