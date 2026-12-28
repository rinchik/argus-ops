import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { Logger } from '../logging/logger.js';
import type { PiConfig } from '../config/index.js';
import { encodeRecord, JsonlFramer } from './framing.js';
import { isCommandResponse, isSessionEvent } from './events.js';
import type {
  AvailableModelsResponseData,
  CommandsResponseData,
  NewSessionResponseData,
  PiCommand,
  PiCommandResponse,
  PiPromptImage,
  PiSessionEvent,
  PromptResponseData,
  StateResponseData,
} from './protocol.js';

/**
 * Pi RPC client.
 *
 * Owns one long-lived `pi --mode rpc --no-session` child process, correlates
 * command responses by id, and re-emits session events. Spawning always uses
 * structured arguments (never a shell); framing follows the Pi RPC docs
 * (strict LF-delimited JSONL).
 */

export interface PiClientEvents {
  /** Any session event, raw. */
  event: [event: PiSessionEvent];
  /** The active run finished; Pi will not continue automatically. */
  settled: [info: { aborted: boolean }];
  /** The child process exited. unexpected=true means we did not ask. */
  exit: [info: { code: number | null; signal: string | null; unexpected: boolean; error?: string }];
  /** A child process was spawned and answered its first RPC command. */
  ready: [info: { pid: number; restartAttempt: number }];
  /** Diagnostics line from the child's stderr (never protocol data). */
  stderr: [line: string];
}

export interface PiClientOptions {
  readonly config: PiConfig;
  readonly logger: Logger;
  /** Extra environment for the child process (merged over process.env). */
  readonly env?: NodeJS.ProcessEnv;
  /** Command response timeout (default 30s). */
  readonly commandTimeoutMs?: number;
  /** Auto-restart the child after an unexpected exit (default true). */
  readonly autoRestart?: boolean;
  /** Maximum consecutive auto-restarts before giving up (default 5). */
  readonly maxRestartAttempts?: number;
  /** Test hook: replace spawn entirely. The real executable is always `pi`. */
  readonly spawnFn?: (args: string[], options: SpawnOptions) => ChildProcess;
}

interface PendingCommand {
  resolve(response: PiCommandResponse): void;
  reject(err: Error): void;
  timer: NodeJS.Timeout;
}

interface SettledWaiter {
  resolve(info: { aborted: boolean }): void;
  reject(err: Error): void;
}

export class PiClient extends EventEmitter<PiClientEvents> {
  private readonly logger: Logger;
  private readonly piConfig: PiConfig;
  private readonly env: NodeJS.ProcessEnv | undefined;
  private readonly commandTimeoutMs: number;
  private readonly autoRestart: boolean;
  private readonly maxRestartAttempts: number;
  private readonly spawnFn: (args: string[], options: SpawnOptions) => ChildProcess;

  private child: ChildProcess | null = null;
  private framer = new JsonlFramer();
  private stderrBuffer = '';
  private readonly pending = new Map<string, PendingCommand>();
  private settledWaiters: SettledWaiter[] = [];
  private shuttingDown = false;
  private restartAttempts = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  private lastSettled: { aborted: boolean } | null = null;

  constructor(options: PiClientOptions) {
    super();
    this.logger = options.logger;
    this.piConfig = options.config;
    this.env = options.env;
    this.commandTimeoutMs = options.commandTimeoutMs ?? 30_000;
    this.autoRestart = options.autoRestart ?? true;
    this.maxRestartAttempts = options.maxRestartAttempts ?? 5;
    this.spawnFn = options.spawnFn ?? ((args, options) => spawn('pi', args, options));
  }

  /** Spawn the child process and verify the RPC layer answers. */
  start(): Promise<void> {
    if (this.child) return Promise.resolve();
    this.shuttingDown = false;
    const child = this.spawnProcess();
    this.child = child;
    this.logger.info({ pid: child.pid ?? -1 }, 'pi spawned');
    this.framer = new JsonlFramer();
    this.stderrBuffer = '';
    this.lastSettled = null;

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => this.onStdout(chunk));
    child.stderr?.on('data', (chunk: string) => this.onStderr(chunk));
    child.on('error', (err) => this.onProcessError(err));
    child.on('exit', (code, signal) => this.onExit(code, signal));

    // A command round-trip proves the RPC layer is alive. If the probe fails
    // we still resolve (the child may come good); failures are logged.
    return this.sendCommand({ type: 'get_state' }, 15_000)
      .then(() => {
        this.emit('ready', { pid: child.pid ?? -1, restartAttempt: this.restartAttempts });
      })
      .catch((err: Error) => {
        this.logger.warn({ err: err.message }, 'pi rpc startup handshake failed');
      })
      .then(() => undefined);
  }

  private spawnProcess(): ChildProcess {
    const pi = this.piConfig;
    const args: string[] = [
      '--mode',
      'rpc',
      '--no-session',
      '--no-approve',
      '--agent-dir',
      pi.agentDir,
    ];
    if (pi.provider) args.push('--provider', pi.provider);
    if (pi.model) args.push('--model', pi.model);
    if (pi.thinking) args.push('--thinking', pi.thinking);
    args.push('--tools', pi.tools.join(','));
    // Configured Pi resources (skills / extensions / prompt templates /
    // packages). Structured argv only; each path is one argument. Extra
    // directories use the same flags as explicit paths; Pi package
    // directories load via --extension (package discovery rules).
    // --tools above remains the tool boundary regardless of what an
    // extension registers.
    for (const path of pi.extensions) args.push('--extension', path);
    for (const path of pi.extraExtensionDirs) args.push('--extension', path);
    for (const path of pi.extraPackageDirs) args.push('--extension', path);
    for (const path of pi.skills) args.push('--skill', path);
    for (const path of pi.extraSkillDirs) args.push('--skill', path);
    for (const path of pi.promptTemplates) args.push('--prompt-template', path);
    for (const path of pi.extraPromptDirs) args.push('--prompt-template', path);
    if (pi.noExtensions) args.push('--no-extensions');
    if (pi.noSkills) args.push('--no-skills');
    if (pi.noPromptTemplates) args.push('--no-prompt-templates');
    if (pi.appendSystemPromptFile && existsSync(pi.appendSystemPromptFile)) {
      args.push('--append-system-prompt', pi.appendSystemPromptFile);
    }
    return this.spawnFn(args, {
      cwd: pi.workdir,
      env: { ...process.env, ...this.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: false,
    });
  }

  // --- command plumbing --------------------------------------------------------

  /** Send a command and wait for its correlated response. */
  sendCommand<T = unknown>(
    command: PiCommand,
    timeoutMs = this.commandTimeoutMs,
  ): Promise<PiCommandResponse<T>> {
    const child = this.child;
    if (!child || !child.stdin || child.exitCode !== null || child.killed) {
      return Promise.reject(new Error('pi process is not running'));
    }
    const id = command.id ?? randomUUID();
    const payload: PiCommand = { ...command, id };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`pi command timed out: ${command.type} (${timeoutMs}ms)`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (response: PiCommandResponse) => void,
        reject,
        timer,
      });
      child.stdin!.write(encodeRecord(payload), 'utf8', (err) => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
            entry.reject(new Error(`failed to write to pi stdin: ${err.message}`));
          }
        }
      });
    });
  }

  /** Prompt Pi. Resolves once the prompt is accepted/queued/handled. */
  async prompt(
    message: string,
    images?: readonly PiPromptImage[],
    _options?: { sessionId?: string; modelId?: string },
  ): Promise<PromptResponseData> {
    // Each prompt starts a new run; a previous settlement must not satisfy
    // a waitForSettled registered for this one.
    this.lastSettled = null;
    const response = await this.sendCommand<PromptResponseData>({
      type: 'prompt',
      message,
      ...(images && images.length > 0 ? { images } : {}),
    });
    if (!response.success) {
      throw new Error(`prompt rejected: ${response.error ?? 'unknown error'}`);
    }
    const disposition = response.data?.disposition;
    if (disposition !== 'started' && disposition !== 'queued' && disposition !== 'handled') {
      throw new Error(`prompt response missing disposition: ${JSON.stringify(response.data)}`);
    }
    return { disposition };
  }

  /** Reset the active session (fresh model context). */
  async newSession(): Promise<NewSessionResponseData> {
    const response = await this.sendCommand<NewSessionResponseData>({ type: 'new_session' });
    if (!response.success) {
      throw new Error(`new_session failed: ${response.error ?? 'unknown error'}`);
    }
    return response.data ?? { cancelled: false };
  }

  /** Discoverable commands from loaded extensions/templates/skills. */
  async getCommands(): Promise<CommandsResponseData> {
    const response = await this.sendCommand<CommandsResponseData>({ type: 'get_commands' });
    if (!response.success) {
      throw new Error(`get_commands failed: ${response.error ?? 'unknown error'}`);
    }
    return response.data ?? { commands: [] };
  }

  /** All models configured for this Pi instance. */
  async getAvailableModels(): Promise<AvailableModelsResponseData> {
    const response = await this.sendCommand<AvailableModelsResponseData>({
      type: 'get_available_models',
    });
    if (!response.success) {
      throw new Error(`get_available_models failed: ${response.error ?? 'unknown error'}`);
    }
    return response.data ?? { models: [] };
  }

  /** Abort the current operation and wait for the session to idle. */
  async abort(): Promise<void> {
    const response = await this.sendCommand({ type: 'abort' }, this.commandTimeoutMs * 2);
    if (!response.success) {
      throw new Error(`abort failed: ${response.error ?? 'unknown error'}`);
    }
  }

  /** Current session state (sessionId, model, streaming flags). */
  async getState(): Promise<StateResponseData> {
    const response = await this.sendCommand<StateResponseData>({ type: 'get_state' });
    if (!response.success) {
      throw new Error(`get_state failed: ${response.error ?? 'unknown error'}`);
    }
    return response.data ?? {};
  }

  /**
   * Resolve when Pi reports agent_settled (no automatic work remains).
   * Rejects on timeout or process exit.
   */
  waitForSettled(timeoutMs: number): Promise<{ aborted: boolean }> {
    if (this.lastSettled) {
      return Promise.resolve(this.lastSettled);
    }
    if (!this.isRunning()) {
      return Promise.reject(new Error('pi process is not running'));
    }
    return new Promise((resolve, reject) => {
      const waiter: SettledWaiter = {
        resolve: (info) => {
          clearTimeout(timer);
          resolve(info);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };
      const timer = setTimeout(() => {
        this.settledWaiters = this.settledWaiters.filter((w) => w !== waiter);
        reject(new Error(`timed out waiting for agent_settled (${timeoutMs}ms)`));
      }, timeoutMs);
      this.settledWaiters.push(waiter);
    });
  }

  isRunning(): boolean {
    const child = this.child;
    return child !== null && child.exitCode === null && !child.killed;
  }

  isShuttingDown(): boolean {
    return this.shuttingDown;
  }

  /** Restart attempt counter (exposed for tests/metrics). */
  getRestartAttempts(): number {
    return this.restartAttempts;
  }

  // --- stream handling -----------------------------------------------------------

  private onStdout(chunk: string): void {
    for (const output of this.framer.push(chunk)) {
      if (output.kind === 'parse_error') {
        this.logger.warn({ error: output.error }, 'malformed JSONL record from pi ignored');
        continue;
      }
      const value = output.value;
      if (isCommandResponse(value)) {
        this.handleResponse(value as PiCommandResponse);
        continue;
      }
      if (isSessionEvent(value)) {
        this.handleSessionEvent(value);
        continue;
      }
      this.logger.debug({ record: value }, 'unrecognized record from pi ignored');
    }
  }

  private handleResponse(response: PiCommandResponse): void {
    if (!response.id) return;
    const pending = this.pending.get(response.id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(response.id);
    pending.resolve(response);
  }

  private handleSessionEvent(event: PiSessionEvent): void {
    this.emit('event', event);
    if (event.type === 'agent_settled') {
      const info = { aborted: event.aborted === true };
      this.lastSettled = info;
      const waiters = this.settledWaiters;
      this.settledWaiters = [];
      for (const waiter of waiters) waiter.resolve(info);
      this.emit('settled', info);
    }
  }

  private onStderr(chunk: string): void {
    this.stderrBuffer += chunk;
    let newlineIndex = this.stderrBuffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = this.stderrBuffer.slice(0, newlineIndex).replace(/\r$/, '');
      this.stderrBuffer = this.stderrBuffer.slice(newlineIndex + 1);
      if (line.length > 0) this.emit('stderr', line);
      newlineIndex = this.stderrBuffer.indexOf('\n');
    }
  }

  private onProcessError(err: Error): void {
    this.logger.error({ err: err.message }, 'pi process error');
  }

  private onExit(code: number | null, signal: NodeJS.Signals | null): void {
    const unexpected = !this.shuttingDown;
    const reason = new Error(`pi process exited (code=${code}, signal=${signal})`);
    this.failAllPending(reason);
    this.rejectSettledWaiters(reason);
    this.child = null;
    this.emit('exit', { code, signal, unexpected });
    if (unexpected && this.autoRestart) {
      this.scheduleRestart();
    }
  }

  private scheduleRestart(): void {
    this.restartAttempts += 1;
    if (this.restartAttempts > this.maxRestartAttempts) {
      this.logger.error(
        { attempts: this.restartAttempts },
        'pi restart attempts exhausted; operator action required',
      );
      return;
    }
    const delayMs = Math.min(1000 * 2 ** (this.restartAttempts - 1), 30_000);
    this.logger.warn(
      { delayMs, attempt: this.restartAttempts },
      'restarting pi after unexpected exit',
    );
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start().catch((err: Error) => {
        this.logger.error({ err: err.message }, 'pi restart failed');
      });
    }, delayMs);
    this.restartTimer.unref?.();
  }

  private failAllPending(err: Error): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
  }

  private rejectSettledWaiters(err: Error): void {
    const waiters = this.settledWaiters;
    this.settledWaiters = [];
    for (const waiter of waiters) waiter.reject(err);
  }

  /**
   * Graceful shutdown: close stdin (Pi disposes its runtime and exits),
   * escalate to SIGTERM, then SIGKILL after the configured timeout.
   */
  async stop(): Promise<void> {
    this.shuttingDown = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const child = this.child;
    if (!child || child.exitCode !== null) {
      this.child = null;
      return;
    }

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(termTimer);
        clearTimeout(killTimer);
        resolve();
      };
      child.once('exit', finish);
      try {
        child.stdin?.end();
      } catch {
        // stdin already closed; the signal timers below still apply.
      }
      const termTimer = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch {
          finish();
        }
      }, this.piConfig.shutdownTimeoutMs);
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          finish();
        }
      }, this.piConfig.shutdownTimeoutMs + 5_000);
      termTimer.unref?.();
      killTimer.unref?.();
    });
    this.child = null;
  }
}
