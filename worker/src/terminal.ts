import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';

/**
 * Manual container terminal (task 06.3). Operator-only,
 * never model-callable. Each session is a lease: recent
 * authentication flag, cwd inside an allowed root, byte/
 * rate/duration bounds. The shell runs under a real PTY
 * allocated by util-linux `script` (no node-pty dependency):
 * line discipline, echo, job control and window size are
 * genuine terminal semantics. Child processes are killed on
 * close and on lease expiry — no orphans.
 */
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
    if (this.sessions.has(id)) throw new TerminalError('terminal already open');
    const canonical = existsSync(cwd) ? realpathSync(cwd) : null;
    if (!canonical) throw new TerminalError('cwd does not exist');
    const inside = this.options.roots.some((root) => {
      const rootCanonical = existsSync(root) ? realpathSync(root) : root;
      return canonical === rootCanonical || canonical.startsWith(rootCanonical + sep);
    });
    if (!inside) throw new TerminalError('cwd outside allowed roots');
    // Prefer bash (real line editing: End/Home/arrows bind
    // properly); dash prints raw escape sequences for keys
    // it does not bind (P.3c).
    const shell = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
    const child = spawn('script', ['-qec', `${shell} -i`, '/dev/null'], {
      cwd: canonical,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, TERM: 'xterm-256color' },
    });
    const session: Session = {
      child,
      bytes: 0,
      expiresAt: Date.now() + (this.options.maxDurationMs ?? 15 * 60 * 1000),
      timer: setTimeout(() => this.close(id), this.options.maxDurationMs ?? 15 * 60 * 1000),
      chunks: [],
      nextOffset: 0,
      exitCode: null,
      cols: 80,
      rows: 24,
    };
    session.timer.unref?.();
    const record = (data: Buffer): void => {
      const text = data.toString('utf8');
      session.chunks.push({ data: text, offset: session.nextOffset });
      session.nextOffset += text.length;
      while (session.chunks.length > 200) session.chunks.shift();
    };
    // `script` merges the PTY slave's stdout/stderr into its
    // own stdout; stderr here is script's own diagnostics.
    child.stdout?.on('data', record);
    child.on('exit', (code) => {
      session.exitCode = code ?? -1;
      clearTimeout(session.timer);
      // Keep the session briefly so output/exit can be read after exit;
      // expiry cleanup happens on close or next lease check.
      session.timer = setTimeout(() => this.sessions.delete(id), 60_000);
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
      this.close(id);
      throw new TerminalError('lease expired');
    }
    if (session.bytes + data.length > (this.options.maxBytes ?? 1_000_000)) {
      throw new TerminalError('byte bound exceeded');
    }
    session.bytes += data.length;
    session.child.stdin?.write(data);
  }

  /** Set the PTY window size through the shell's own `stty`;
   *  the ioctl lands on the PTY slave, so `stty size` and
   *  full-screen programs see the real dimensions. */
  resize(id: string, cols: number, rows: number): void {
    const session = this.sessions.get(id);
    if (!session) throw new TerminalError('terminal not open');
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 10 || rows < 3) {
      throw new TerminalError('invalid terminal size');
    }
    if (session.cols === cols && session.rows === rows) return;
    session.cols = cols;
    session.rows = rows;
    session.child.stdin?.write(`stty -echo; stty rows ${rows} cols ${cols}; stty echo\n`);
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
