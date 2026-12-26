import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JsonlFramer, encodeRecord, type RunEvent } from '@argus/runner-protocol';
import type { PiProcess, WorkerTurn } from './pi-process.js';
import type { ToolGate } from './pi-extension/gate.js';

/**
 * Real Pi RPC adapter (task 04.1). Spawns the pinned Linux Pi
 * with structured argv, explicit profile/session paths, a
 * minimal environment, LF-only framing, bounded stderr, and
 * SIGTERM-then-SIGKILL shutdown. Shared mode never passes
 * --no-session: sessions persist under the scoped session dir.
 */
export interface PiRpcOptions {
  readonly piExecutable: string;
  /** Arguments placed before the Pi flags (test shim: fixture script). */
  readonly argsPrefix?: readonly string[];
  readonly agentDir: string;
  readonly sessionDir: string;
  readonly cwd: string;
  readonly homeDir: string;
  /** When set, the blocking tool_call extension is loaded and every
   *  tool call is decided by this gate before it executes (04.9b1). */
  readonly toolGate?: ToolGate;
  /** Explicit project-trust decision. Default false (--no-approve). */
  readonly trustProject?: boolean;
  /** Test override for the gate extension file. */
  readonly gateExtensionPath?: string;
}

const MAX_STDERR_BYTES = 64 * 1024;

export interface PiToolCall {
  readonly toolCallId: string;
  readonly name: string;
  readonly args: unknown;
}

export class PiRpcProcess implements PiProcess {
  readonly id = 'pi-rpc';
  private child: ChildProcess | null = null;
  private readonly framer = new JsonlFramer();
  private readonly listeners = new Set<(event: RunEvent) => void>();
  private readonly toolCallListeners = new Set<(call: PiToolCall) => void>();
  private readonly exitListeners = new Set<() => void>();
  private readonly cursors = new Map<string, number>();
  private stderrTail = '';
  private readyPromise: Promise<void> | null = null;
  private readonly activeRun = new Map<string, { sessionId: string; epoch: number }>(); // runId -> mapping
  private readonly runSessions = new Map<string, string>(); // runId -> last resolved session id
  private gateServer: Server | null = null;
  private readonly gateToken = randomUUID();

  constructor(private readonly options: PiRpcOptions) {}

  private gateExtensionFile(): string {
    if (this.options.gateExtensionPath) return this.options.gateExtensionPath;
    // Source layout under Vitest (worker/src) and compiled layout
    // (worker/dist/src) both keep the extension next to this module.
    for (const ext of ['.ts', '.js']) {
      const candidate = fileURLToPath(
        new URL(`./pi-extension/argus-tool-gate${ext}`, import.meta.url),
      );
      if (existsSync(candidate)) return candidate;
    }
    return fileURLToPath(new URL('./pi-extension/argus-tool-gate.js', import.meta.url));
  }

  /** Start the loopback-only gate server Pi's extension consults. */
  private startGateServer(): Promise<number> {
    if (!this.options.toolGate) return Promise.resolve(0);
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        const expected = Buffer.from(`Bearer ${this.gateToken}`);
        const presented = Buffer.from(String(req.headers['authorization'] ?? ''));
        if (
          req.method !== 'POST' ||
          req.url !== '/gate' ||
          presented.length !== expected.length ||
          !timingSafeEqual(presented, expected)
        ) {
          res.writeHead(401, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ allow: false, reason: 'unauthorized' }));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        req.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 64 * 1024) {
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on('end', () => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
          } catch {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ allow: false, reason: 'invalid request' }));
            return;
          }
          const call = parsed as { toolCallId?: unknown; toolName?: unknown; input?: unknown };
          if (typeof call.toolCallId !== 'string' || typeof call.toolName !== 'string') {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ allow: false, reason: 'invalid request' }));
            return;
          }
          const decision = this.options.toolGate!.evaluate({
            toolCallId: call.toolCallId,
            name: call.toolName,
            args: call.input ?? {},
          });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify(
              decision.verdict === 'allow'
                ? { allow: true }
                : { allow: false, reason: decision.reason },
            ),
          );
        });
      });
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        this.gateServer = server;
        resolve((server.address() as { port: number }).port);
      });
    });
  }

  onExit(listener: () => void): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  onToolCall(listener: (call: PiToolCall) => void): () => void {
    this.toolCallListeners.add(listener);
    return () => {
      this.toolCallListeners.delete(listener);
    };
  }

  onEvent(listener: (event: RunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get lastStderr(): string {
    return this.stderrTail;
  }

  /** Spawn (once) and wait for the first get_state response. */
  ensureReady(timeoutMs = 10_000): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = this.startGateServer().then(
      (gatePort) =>
        new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('pi readiness timeout')), timeoutMs);
          const child = spawn(
            this.options.piExecutable,
            [
              ...(this.options.argsPrefix ?? []),
              '--mode',
              'rpc',
              // Explicit trust decision only; never blind auto-trust.
              ...(this.options.trustProject ? ['--approve'] : ['--no-approve']),
              '--offline',
              '--agent-dir',
              this.options.agentDir,
              '--session-dir',
              this.options.sessionDir,
              ...(this.options.toolGate ? ['--extension', this.gateExtensionFile()] : []),
            ],
            {
              cwd: this.options.cwd,
              env: {
                PATH: process.env['PATH'] ?? '',
                HOME: this.options.homeDir,
                PI_CODING_AGENT_DIR: this.options.agentDir,
                LANG: 'C.UTF-8',
                ...(this.options.toolGate && gatePort
                  ? {
                      ARGUS_TOOL_GATE_URL: `http://127.0.0.1:${gatePort}/gate`,
                      ARGUS_TOOL_GATE_TOKEN: this.gateToken,
                    }
                  : {}),
              },
              stdio: ['pipe', 'pipe', 'pipe'],
            },
          );
          this.child = child;
          child.stderr?.on('data', (chunk: Buffer) => {
            this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-MAX_STDERR_BYTES);
          });
          child.stdout?.on('data', (chunk: Buffer) => {
            for (const output of this.framer.push(chunk.toString('utf8'))) {
              if (output.kind !== 'record') continue;
              const record = output.value as { type?: string; success?: boolean };
              if (record.type === 'response' && record.success) {
                clearTimeout(timer);
                resolve();
              }
              this.handleRecord(output.value);
            }
          });
          child.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
          });
          child.on('exit', () => {
            this.child = null;
            this.readyPromise = null;
            for (const listener of this.exitListeners) listener();
          });
          this.send({ type: 'get_state' });
        }),
    );
    return this.readyPromise;
  }

  /** Native session id resolved for a run, when Pi has reported one. */
  sessionIdFor(runId: string): string | undefined {
    return this.runSessions.get(runId) ?? this.activeRun.get(runId)?.sessionId;
  }

  submitTurn(turn: WorkerTurn): void {
    if (!this.child) throw new Error('pi process is not running');
    this.activeRun.set(turn.runId, { sessionId: turn.sessionId ?? 'pending', epoch: turn.epoch });
    if (turn.sessionId) this.runSessions.set(turn.runId, turn.sessionId);
    this.emit({ type: 'run.started', sessionId: turn.sessionId ?? 'pending' }, turn.runId);
    this.send({
      type: 'prompt',
      message: turn.prompt,
      ...(turn.sessionId ? { sessionId: turn.sessionId } : {}),
    });
  }

  abort(runId: string): void {
    if (!this.activeRun.has(runId)) return;
    this.send({ type: 'abort' });
  }

  stop(): void {
    this.gateServer?.close();
    this.gateServer = null;
    const child = this.child;
    if (!child) return;
    let exited = false;
    const onExit = (): void => {
      exited = true;
    };
    child.once('exit', onExit);
    child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (!exited) child.kill('SIGKILL');
    }, 2_000);
    timer.unref();
  }

  private send(record: Record<string, unknown>): void {
    this.child?.stdin?.write(encodeRecord(record));
  }

  private nextCursor(runId: string): number {
    const next = (this.cursors.get(runId) ?? 0) + 1;
    this.cursors.set(runId, next);
    return next;
  }

  private emit(partial: Record<string, unknown>, runId: string, epochOverride?: number): void {
    const event = {
      protocolVersion: 1 as const,
      kind: 'event' as const,
      runId,
      cursor: this.nextCursor(runId),
      epoch: epochOverride ?? this.activeRun.get(runId)?.epoch ?? 0,
      ...partial,
    } as RunEvent;
    for (const listener of this.listeners) listener(event);
  }

  private handleRecord(record: unknown): void {
    const value = record as {
      type?: string;
      assistantMessageEvent?: { type?: string; delta?: string };
      sessionId?: string;
      toolCallId?: string;
      toolName?: string;
      args?: unknown;
    };
    if (value.type === 'tool_execution_start' && value.toolCallId && value.toolName) {
      // Observation only: authorization is decided by the blocking
      // tool_call extension before execution (04.9b1). Never abort
      // here — the tool may already have been blocked or allowed.
      const call: PiToolCall = {
        toolCallId: value.toolCallId,
        name: value.toolName,
        args: value.args ?? {},
      };
      for (const listener of this.toolCallListeners) listener(call);
      const activeRunId = [...this.activeRun.keys()].at(-1);
      if (activeRunId) {
        this.emit(
          { type: 'run.tool', toolCallId: call.toolCallId, name: call.name, status: 'started' },
          activeRunId,
        );
      }
    }
    if (value.type === 'tool_execution_end' && value.toolCallId && value.toolName) {
      const activeRunId = [...this.activeRun.keys()].at(-1);
      if (activeRunId) {
        this.emit(
          {
            type: 'run.tool',
            toolCallId: value.toolCallId,
            name: value.toolName,
            status: (value as { isError?: boolean }).isError ? 'failed' : 'completed',
          },
          activeRunId,
        );
      }
    }
    const runId = [...this.activeRun.keys()].at(-1);
    if (!runId) return;
    if (
      value.type === 'message_update' &&
      value.assistantMessageEvent?.type === 'text_delta' &&
      value.assistantMessageEvent.delta
    ) {
      // Only ordinary text deltas become run.delta; thinking deltas
      // are never exposed as response text.
      this.emit({ type: 'run.delta', text: value.assistantMessageEvent.delta }, runId);
    } else if (value.type === 'agent_settled') {
      const epoch = this.activeRun.get(runId)?.epoch;
      this.activeRun.delete(runId);
      this.emit({ type: 'run.done' }, runId, epoch);
    } else if (value.type === 'response' && value.sessionId) {
      this.runSessions.set(runId, value.sessionId);
      const current = this.activeRun.get(runId);
      if (current) this.activeRun.set(runId, { ...current, sessionId: value.sessionId });
    }
  }
}
