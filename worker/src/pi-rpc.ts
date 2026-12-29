import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JsonlFramer, encodeRecord, type RunEvent } from '@argus/runner-protocol';
import type { PiProcess, SubmitOutcome, WorkerTurn } from './pi-process.js';
import type { ToolGate } from './pi-extension/gate.js';
import { readSessionHeader, resolveSessionFile } from './session-discovery.js';
import { validateSessionCwd } from './cwd-policy.js';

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
  /** Project roots a stored session header cwd may resolve inside. */
  readonly allowedCwds?: readonly string[];
  readonly homeDir: string;
  /** When set, the blocking tool_call extension is loaded and every
   *  tool call is decided by this gate before it executes (04.9b1). */
  readonly toolGate?: ToolGate;
  /** Extra reviewed env for extensions (e.g. ARGUS_MEMORY_FILE). */
  readonly extensionEnv?: Readonly<Record<string, string>>;
  /** Structured SSH read-only probe executor (09.0c2). */
  readonly sshProbe?: (request: {
    alias: string;
    probe: 'health' | 'log-tail' | 'command';
    lines?: number;
    command?: string;
  }) => Promise<{ output: string }>;
  /** Explicit project-trust decision. Default false (--no-approve). */
  readonly trustProject?: boolean;
  /** Test override for the gate extension file. */
  readonly gateExtensionPath?: string;
  /** Provider used when a turn's modelId has no provider prefix. */
  readonly defaultProvider?: string;
  /** When set, the session's actual model must be allowlisted before prompting. */
  readonly modelAllowlist?: readonly string[];
  /** Re-checked at every tool-effect decision (04.9e2). */
  readonly ownershipCheck?: () => boolean;
  /** When set, the session model's exact base URL must match
   *  an allowlisted local endpoint before prompting (04.9e3). */
  readonly endpointAllowlist?: readonly string[];
  /** How long an ungranted tool call waits for an operator
   *  approval before being denied (04.9e7b). Default 30s. */
  readonly approvalTimeoutMs?: number;
}

const MAX_STDERR_BYTES = 64 * 1024;

/** Cap tool results forwarded for live display; the session file
 *  remains the full record. */
function boundedToolResult(result: unknown): unknown {
  if (result === undefined) return undefined;
  try {
    const text = JSON.stringify(result);
    if (text !== undefined && text.length > 64_000) {
      return { truncated: true, preview: text.slice(0, 64_000) };
    }
  } catch {
    return { truncated: true, preview: String(result).slice(0, 64_000) };
  }
  return result;
}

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

  private sshExtensionFile(): string {
    for (const ext of ['.ts', '.js']) {
      const candidate = fileURLToPath(new URL(`./pi-extension/argus-ssh${ext}`, import.meta.url));
      if (existsSync(candidate)) return candidate;
    }
    return fileURLToPath(new URL('./pi-extension/argus-ssh.js', import.meta.url));
  }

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
          (req.url !== '/gate' && req.url !== '/ssh') ||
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
        req.on('end', async () => {
          if (req.url === '/ssh') {
            // Allowlisted read-only SSH probes only (09.0c2).
            // The handler re-validates the alias against the
            // target declaration and rejects anything else.
            if (!this.options.sshProbe) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'ssh probes are not wired' }));
              return;
            }
            let parsed: unknown;
            try {
              parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
            } catch {
              res.writeHead(400, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'invalid request' }));
              return;
            }
            const call = parsed as {
              alias?: unknown;
              probe?: unknown;
              lines?: unknown;
              command?: unknown;
            };
            const probeOk =
              call.probe === 'health' ||
              call.probe === 'log-tail' ||
              (call.probe === 'command' &&
                typeof call.command === 'string' &&
                call.command.length >= 1 &&
                call.command.length <= 500);
            if (
              typeof call.alias !== 'string' ||
              !probeOk ||
              (call.lines !== undefined &&
                (typeof call.lines !== 'number' || call.lines < 1 || call.lines > 200))
            ) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'probe is not allowlisted' }));
              return;
            }
            // Revalidate live ownership at the effect point
            // (09.1a4.3): a released lease must never execute
            // an SSH probe from a stale chat turn.
            if (this.options.ownershipCheck && !this.options.ownershipCheck()) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'ownership lease not held' }));
              return;
            }
            try {
              const result = await this.options.sshProbe({
                alias: call.alias,
                probe: call.probe as 'health' | 'log-tail' | 'command',
                lines: typeof call.lines === 'number' ? call.lines : undefined,
                command: typeof call.command === 'string' ? call.command : undefined,
              });
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: true, output: result.output }));
            } catch {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'ssh probe failed' }));
            }
            return;
          }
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
          if (this.options.ownershipCheck && !this.options.ownershipCheck()) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ allow: false, reason: 'ownership lease not held' }));
            return;
          }
          const runId = [...this.activeRun.keys()][0];
          const epoch = runId ? this.activeRun.get(runId)?.epoch : undefined;
          const toolCall = {
            toolCallId: call.toolCallId,
            name: call.toolName,
            args: call.input ?? {},
          };
          const first = this.options.toolGate!.evaluate(toolCall, runId, epoch);
          if (first.verdict === 'allow') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ allow: true }));
            return;
          }
          // Denied but potentially approvable: request a durable
          // operator approval and hold the blocking call until a
          // one-use grant for the exact action arrives (04.9e7b).
          // Credential-path denies never wait.
          if (first.reason === 'grant-invalid' && runId) {
            this.emit(
              {
                type: 'run.approval_requested',
                tool: toolCall.name,
                args: toolCall.args,
              },
              runId,
              epoch,
            );
            const deadline = Date.now() + (this.options.approvalTimeoutMs ?? 30_000);
            while (Date.now() < deadline) {
              if (this.options.ownershipCheck && !this.options.ownershipCheck()) break;
              await new Promise((resolve) => setTimeout(resolve, 250));
              const decision = this.options.toolGate!.evaluate(toolCall, runId, epoch);
              if (decision.verdict === 'allow') {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ allow: true }));
                return;
              }
            }
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ allow: false, reason: first.reason }));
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

  /** Spawn (once) and wait for the first correlated get_state response. */
  ensureReady(timeoutMs = 10_000): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      const gatePort = await this.startGateServer();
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
          ...(this.options.sshProbe ? ['--extension', this.sshExtensionFile()] : []),
        ],
        {
          cwd: this.options.cwd,
          env: {
            PATH: process.env['PATH'] ?? '',
            HOME: this.options.homeDir,
            PI_CODING_AGENT_DIR: this.options.agentDir,
            LANG: 'C.UTF-8',
            // Model traffic tunnels through the scoped egress
            // gateway (CONNECT allowlist) when the worker sets
            // these; Pi honors them via its proxy dispatcher.
            ...(process.env['HTTP_PROXY'] ? { HTTP_PROXY: process.env['HTTP_PROXY'] } : {}),
            ...(process.env['HTTPS_PROXY'] ? { HTTPS_PROXY: process.env['HTTPS_PROXY'] } : {}),
            ...(process.env['NO_PROXY'] ? { NO_PROXY: process.env['NO_PROXY'] } : {}),
            ...(this.options.extensionEnv ?? {}),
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
          this.handleRecord(output.value);
        }
      });
      child.on('error', (error) => {
        this.failPending(error);
      });
      child.on('exit', () => {
        this.child = null;
        this.readyPromise = null;
        this.handleExit();
        for (const listener of this.exitListeners) listener();
      });
      await this.request({ type: 'get_state' }, timeoutMs);
    })();
    return this.readyPromise;
  }

  /** Correlate a run to the single active turn; exit fails it loudly. */
  private handleExit(): void {
    for (const [runId, turn] of [...this.activeRun]) {
      this.activeRun.delete(runId);
      this.emit(
        { type: 'run.error', code: 'pi_exited', message: 'pi process exited' },
        runId,
        turn.epoch,
      );
    }
    this.failPending(new Error('pi process exited'));
  }

  private failPending(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  /** Send a command with a unique id; resolve with its response data. */
  private request<T = unknown>(record: Record<string, unknown>, timeoutMs = 10_000): Promise<T> {
    if (!this.child) return Promise.reject(new Error('pi process is not running'));
    const id = `rpc-${++this.requestSeq}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`pi ${String(record['type'])} timeout`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send({ id, ...record });
    });
  }

  private pending = new Map<
    string,
    {
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private requestSeq = 0;

  /** Native session id resolved for a run, when Pi has reported one. */
  sessionIdFor(runId: string): string | undefined {
    return this.runSessions.get(runId) ?? this.activeRun.get(runId)?.sessionId;
  }

  /** Resolve a requested session id to its file, or null when none exists yet.
   *  Recursive header lookup (09.1a1): Pi 1.12 nests session files. */
  private sessionFileFor(sessionId: string): string | null {
    return resolveSessionFile(this.options.sessionDir, sessionId);
  }

  async submitTurn(turn: WorkerTurn): Promise<SubmitOutcome> {
    if (!this.child) throw new Error('pi process is not running');
    if (this.activeRun.size > 0) throw new Error('a pi turn is already active');
    this.activeRun.set(turn.runId, { sessionId: turn.sessionId ?? 'pending', epoch: turn.epoch });
    try {
      // Session selection: reopen by file path (never --session-id
      // for an existing session); otherwise start a fresh session.
      if (turn.sessionId) {
        const file = this.sessionFileFor(turn.sessionId);
        if (file) {
          // Honor the stored cwd only when it validates inside
          // an allowed project root; an untrusted or outside
          // header cwd denies resume instead of silently
          // continuing in the sessions directory (09.1a4.2).
          const header = readSessionHeader(file);
          if (header?.cwd !== undefined && this.options.allowedCwds?.length) {
            if (
              typeof header.cwd !== 'string' ||
              !validateSessionCwd(header.cwd, this.options.allowedCwds)
            ) {
              throw new Error('session header cwd is outside allowed project roots');
            }
          }
          const data = await this.request<{ cancelled?: boolean }>({
            type: 'switch_session',
            sessionPath: file,
          });
          if (data.cancelled) throw new Error('session switch cancelled');
        } else {
          // A requested session id that resolves to no file is
          // a rejection, never a silent new session (09.1a4).
          throw new Error('requested session not found');
        }
      } else {
        const data = await this.request<{ cancelled?: boolean }>({ type: 'new_session' });
        if (data.cancelled) throw new Error('new session cancelled');
      }
      if (turn.thinkingLevel) {
        await this.request({ type: 'set_thinking_level', thinkingLevel: turn.thinkingLevel });
      }
      if (turn.modelId) {
        const [provider, ...rest] = turn.modelId.split('/');
        const modelId = rest.length ? rest.join('/') : provider;
        const resolvedProvider = rest.length ? provider : this.options.defaultProvider;
        if (!resolvedProvider)
          throw new Error('modelId must be provider/model or a default provider is required');
        await this.request({ type: 'set_model', provider: resolvedProvider, modelId });
      }
      // Verify the session's actual model before any prompt:
      // saved-session models must be allowlisted too.
      const state = await this.request<{
        sessionId?: string;
        model?: { provider?: string; id?: string; baseUrl?: string };
      }>({
        type: 'get_state',
      });
      if (state.sessionId) {
        this.runSessions.set(turn.runId, state.sessionId);
        this.activeRun.set(turn.runId, { sessionId: state.sessionId, epoch: turn.epoch });
      }
      // Fail closed: with an allowlist configured, a missing or
      // unrecognized session model is a rejection, not a pass.
      if (this.options.modelAllowlist && !state.model) {
        throw new Error('session model is unknown; refusing to prompt');
      }
      if (state.model && this.options.modelAllowlist) {
        const candidates = [
          `${state.model.provider ?? ''}/${state.model.id ?? ''}`,
          state.model.id ?? '',
        ];
        if (!candidates.some((c) => c && this.options.modelAllowlist!.includes(c))) {
          throw new Error('session model is not in the local allowlist');
        }
      }
      if (this.options.endpointAllowlist && state.model) {
        const baseUrl = (state.model.baseUrl ?? '').replace(/\/+$/, '');
        const allowed = this.options.endpointAllowlist.some(
          (endpoint) => endpoint.replace(/\/+$/, '') === baseUrl,
        );
        if (!allowed) throw new Error('session model endpoint is not in the local allowlist');
      }
      this.emit(
        {
          type: 'run.started',
          sessionId: this.runSessions.get(turn.runId) ?? turn.sessionId ?? 'pending',
        },
        turn.runId,
      );
      const data = await this.request<{ disposition?: string }>({
        type: 'prompt',
        message: turn.prompt,
      });
      const disposition =
        data.disposition === 'handled' || data.disposition === 'queued'
          ? data.disposition
          : 'started';
      if (disposition === 'handled') {
        const epoch = this.activeRun.get(turn.runId)?.epoch;
        this.activeRun.delete(turn.runId);
        this.emit({ type: 'run.done' }, turn.runId, epoch);
      }
      return { disposition, sessionId: this.runSessions.get(turn.runId) };
    } catch (error) {
      const epoch = this.activeRun.get(turn.runId)?.epoch;
      this.activeRun.delete(turn.runId);
      this.emit(
        {
          type: 'run.error',
          code: 'turn_rejected',
          message: error instanceof Error ? error.message : 'turn rejected',
        },
        turn.runId,
        epoch,
      );
      throw error;
    }
  }

  abort(runId: string): void {
    if (!this.activeRun.has(runId)) return;
    // Clear queued steering/follow-up first so nothing starts
    // after the abort, then abort the run itself.
    void this.request({ type: 'clear_queue' }, 2_000)
      .catch(() => undefined)
      .then(() => this.send({ type: 'abort' }));
  }

  /** Clear Pi's pending queue for a run (04.9e4). */
  /** Create a fresh Pi session and return the Pi-issued id. */
  async newSession(): Promise<{ sessionId: string }> {
    if (!this.child) throw new Error('pi process is not running');
    const data = await this.request<{ cancelled?: boolean }>({ type: 'new_session' });
    if (data.cancelled) throw new Error('new session cancelled');
    const state = await this.request<{ sessionId?: string }>({ type: 'get_state' });
    if (!state.sessionId) throw new Error('pi did not report a session id');
    return { sessionId: state.sessionId };
  }

  clearQueue(runId: string): void {
    if (!this.activeRun.has(runId)) return;
    void this.request({ type: 'clear_queue' }, 2_000).catch(() => undefined);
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
      id?: string;
      command?: string;
      success?: boolean;
      data?: unknown;
      error?: string;
      assistantMessageEvent?: {
        type?: string;
        delta?: string;
        id?: string;
        toolName?: string;
        args?: unknown;
        contentIndex?: number;
      };
      toolCallId?: string;
      toolName?: string;
      args?: unknown;
      result?: unknown;
      partialResult?: unknown;
      isError?: boolean;
    };
    if (value.type === 'response' && typeof value.id === 'string') {
      const pending = this.pending.get(value.id);
      if (pending) {
        this.pending.delete(value.id);
        clearTimeout(pending.timer);
        if (value.success) pending.resolve(value.data);
        else pending.reject(new Error(value.error ?? `pi ${value.command ?? 'command'} failed`));
      }
      return;
    }
    if (value.type === 'tool_execution_start' && value.toolCallId && value.toolName) {
      // Observation only: authorization is decided by the blocking
      // tool_call extension before execution (04.9b1).
      const call: PiToolCall = {
        toolCallId: value.toolCallId,
        name: value.toolName,
        args: value.args ?? {},
      };
      for (const listener of this.toolCallListeners) listener(call);
      const activeRunId = [...this.activeRun.keys()].at(-1);
      if (activeRunId) {
        this.emit(
          {
            type: 'run.tool',
            toolCallId: call.toolCallId,
            name: call.name,
            status: 'started',
            args: call.args,
          },
          activeRunId,
        );
      }
      return;
    }
    if (value.type === 'tool_execution_update' && value.toolCallId && value.toolName) {
      const activeRunId = [...this.activeRun.keys()].at(-1);
      if (activeRunId) {
        this.emit(
          {
            type: 'run.tool_update',
            toolCallId: value.toolCallId,
            toolName: value.toolName,
            partialResult: value.partialResult,
          },
          activeRunId,
        );
      }
      return;
    }
    if (value.type === 'tool_execution_end' && value.toolCallId && value.toolName) {
      const activeRunId = [...this.activeRun.keys()].at(-1);
      if (activeRunId) {
        this.emit(
          {
            type: 'run.tool',
            toolCallId: value.toolCallId,
            name: value.toolName,
            status: value.isError ? 'failed' : 'completed',
            result: boundedToolResult(value.result),
          },
          activeRunId,
        );
      }
      return;
    }
    if (value.type === 'extension_ui_request' && typeof value.id === 'string') {
      const activeRunId = [...this.activeRun.keys()].at(-1);
      if (activeRunId) {
        const { type: _type, ...request } = value as Record<string, unknown>;
        this.emit({ type: 'run.extension_ui', request }, activeRunId);
      }
      return;
    }
    const runId = [...this.activeRun.keys()].at(-1);
    if (!runId) return;
    const ame = value.assistantMessageEvent;
    if (value.type === 'message_update' && ame?.type === 'thinking_delta' && ame.delta) {
      // Thinking is a live stream for the browser only: it is
      // emitted as run.thinking, never as run.delta/task output.
      this.emit(
        {
          type: 'run.thinking',
          text: ame.delta,
          ...(typeof ame.contentIndex === 'number' ? { contentIndex: ame.contentIndex } : {}),
        },
        runId,
      );
    } else if (
      value.type === 'message_update' &&
      ame?.type === 'text_delta' &&
      ame.delta
    ) {
      this.emit({ type: 'run.delta', text: ame.delta }, runId);
    } else if (value.type === 'message_update' && ame?.type === 'toolcall_delta' && ame.delta) {
      this.emit(
        {
          type: 'run.toolcall',
          toolCallId: ame.id ?? '',
          toolName: ame.toolName ?? '',
          phase: 'delta',
          delta: ame.delta,
          ...(typeof ame.contentIndex === 'number' ? { contentIndex: ame.contentIndex } : {}),
        },
        runId,
      );
    } else if (value.type === 'message_update' && ame?.type === 'toolcall_end') {
      this.emit(
        {
          type: 'run.toolcall',
          toolCallId: ame.id ?? '',
          toolName: ame.toolName ?? '',
          phase: 'end',
          args: ame.args,
          ...(typeof ame.contentIndex === 'number' ? { contentIndex: ame.contentIndex } : {}),
        },
        runId,
      );
    } else if (value.type === 'message_update' && ame?.type === 'toolcall_start') {
      this.emit(
        {
          type: 'run.toolcall',
          toolCallId: ame.id ?? '',
          toolName: ame.toolName ?? '',
          phase: 'start',
          ...(typeof ame.contentIndex === 'number' ? { contentIndex: ame.contentIndex } : {}),
        },
        runId,
      );
    } else if (value.type === 'agent_settled') {
      const epoch = this.activeRun.get(runId)?.epoch;
      this.activeRun.delete(runId);
      this.emit({ type: 'run.done' }, runId, epoch);
    }
  }
}
