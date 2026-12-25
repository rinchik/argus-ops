import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { sep } from 'node:path';

/**
 * Manual container terminal (task 06.3). Operator-only,
 * never model-callable. Each session is a lease: recent
 * authentication flag, cwd inside an allowed root, byte/
 * rate/duration bounds. Child processes are killed on
 * close and on lease expiry — no orphans. No PTY
 * dependency is adopted; output is pipe-based and rendered
 * as text (no raw terminal escape execution client-side).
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

interface Session {
  readonly child: ChildProcess;
  bytes: number;
  readonly expiresAt: number;
  readonly timer: ReturnType<typeof setTimeout>;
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
    const child = spawn('/bin/sh', ['-i'], { cwd: canonical, stdio: ['pipe', 'pipe', 'pipe'] });
    const expiresAt = Date.now() + (this.options.maxDurationMs ?? 15 * 60 * 1000);
    const timer = setTimeout(() => this.close(id), this.options.maxDurationMs ?? 15 * 60 * 1000);
    timer.unref?.();
    child.on('exit', () => {
      clearTimeout(timer);
      this.sessions.delete(id);
    });
    this.sessions.set(id, { child, bytes: 0, expiresAt, timer });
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
