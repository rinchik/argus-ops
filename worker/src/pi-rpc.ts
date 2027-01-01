import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonlFramer, encodeRecord, type RunEvent } from '@argus/runner-protocol';
import type { PiProcess, SubmitOutcome, WorkerTurn } from './pi-process.js';
import type { ToolGate } from './pi-extension/gate.js';
import { toolCallDigest } from './pi-extension/gate.js';
import { readSessionHeader, resolveSessionFile } from './session-discovery.js';
import { readInactiveSessionSnapshot } from './session-snapshot.js';
import { validateSessionCwd } from './cwd-policy.js';
import {
  loadProfileModelCatalog,
  modelInCatalog,
  resolveModelReference,
} from './profile-models.js';
import { SshError } from './ssh/errors.js';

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
  /** Structured SSH execution (09.0c2, R.23). */
  readonly sshProbe?: (request: {
    alias: string;
    probe: 'health' | 'log-tail' | 'command' | 'list';
    lines?: number;
    command?: string;
    preApproved?: boolean;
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
   *  approval before being denied (04.9e7b). Default 120s —
   *  the single effective window shared with the approval
   *  record TTL; the extension fetch allows a transport
   *  margin above it. */
  readonly approvalTimeoutMs?: number;
}

const MAX_STDERR_BYTES = 64 * 1024;

/** Pi built-in tools, in CLI order (settings.json defaultTools
 *  selects the active subset at Pi start). */
const BUILTIN_TOOLS = [
  { name: 'read', description: 'Read a file' },
  { name: 'bash', description: 'Run a shell command' },
  { name: 'edit', description: 'Edit a file' },
  { name: 'write', description: 'Write a file' },
  { name: 'grep', description: 'Search file contents' },
  { name: 'find', description: 'Find files by name' },
  { name: 'ls', description: 'List a directory' },
];

function settingsPath(agentDir: string): string {
  return join(agentDir, 'settings.json');
}

function readDefaultTools(agentDir: string): string[] | undefined {
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(agentDir), 'utf8')) as {
      defaultTools?: unknown;
    };
    if (
      Array.isArray(parsed.defaultTools) &&
      parsed.defaultTools.every((t) => typeof t === 'string')
    ) {
      return parsed.defaultTools as string[];
    }
  } catch {
    // Missing/unreadable settings: Pi defaults apply.
  }
  return undefined;
}

/** Read settings.json, returning {} when absent/unreadable.
 *  Unknown fields are preserved by callers via spread. */
function readSettings(agentDir: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(agentDir), 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Atomic settings write: temp file in the same directory
 *  then rename, so a crash never leaves a truncated
 *  settings.json (P.2c). */
function writeSettings(agentDir: string, next: Record<string, unknown>): void {
  const target = settingsPath(agentDir);
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(tmp, target);
  } catch (error) {
    // The profile root is read-only in the deployed worker
    // (only sessions/memory are writable): surface the real
    // constraint instead of falsely reporting success.
    throw new Error(
      `settings.json is not writable in this deployment; edit it with the Pi CLI (underlying: ${
        error instanceof Error ? error.message : 'write failed'
      })`,
    );
  }
}

function writeDefaultTools(agentDir: string, toolNames: string[]): void {
  writeSettings(agentDir, { ...readSettings(agentDir), defaultTools: toolNames });
}

function clearDefaultTools(agentDir: string): void {
  const current = readSettings(agentDir);
  if (!('defaultTools' in current)) return;
  delete current['defaultTools'];
  writeSettings(agentDir, current);
}

/** Persist the Pi `enabledModels` pattern list. An empty list
 *  removes the key so every model is enabled again (P.2c). */
export function writeEnabledModels(agentDir: string, patterns: string[]): void {
  const current = readSettings(agentDir);
  if (patterns.length === 0) {
    delete current['enabledModels'];
  } else {
    current['enabledModels'] = patterns;
  }
  writeSettings(agentDir, current);
}

/** Keep only finite numeric usage fields from a Pi message. */
function numericUsage(raw: Record<string, unknown>): Record<string, number> | undefined {
  const usage: Record<string, number> = {};
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens'] as const) {
    const value = raw[key];
    if (typeof value === 'number' && Number.isFinite(value)) usage[key] = value;
  }
  return Object.keys(usage).length > 0 ? usage : undefined;
}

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
  private readonly activeRun = new Map<
    string,
    { sessionId: string; epoch: number; cancelling?: boolean }
  >(); // runId -> mapping
  private readonly runSessions = new Map<string, string>(); // runId -> last resolved session id
  private gateServer: Server | null = null;
  private readonly gateToken = randomUUID();
  /** Identical grant-invalid denials per run; after two,
   *  further identical calls fail fast instead of burning
   *  another approval wait (R.18 deterministic loops). */
  private readonly denialCounts = new Map<string, number>();
  /** Grants already consumed by the pre-tool gate, keyed by
   *  `runId:toolCallId`, awaiting the tool's own execution.
   *  The SSH handler consumes this record exactly once and
   *  runs with preApproved — it must never request a second
   *  approval for an action the operator already approved. */
  private readonly approvedToolExecutions = new Map<
    string,
    { digest: string; expiresAt: number }
  >();
  /** Cwd the current child was spawned with (new_session restarts). */
  private spawnCwd: string;
  /** Session Pi currently has active, verified via get_state.
   *  Pi 1.12 allocates an id and prospective file path on
   *  new_session but writes the file only after a message
   *  exists, so a file-less id is legitimate only while it is
   *  this exact active session. */
  private activeSessionId: string | null = null;
  /** True when the active session has no file yet (first turn pending). */
  private activeSessionUnsaved = false;
  private commandsCache: { sessionId: string; cwd: string | null; commands: unknown } | null = null;

  constructor(private readonly options: PiRpcOptions) {
    this.spawnCwd = options.cwd;
  }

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
              toolCallId?: unknown;
              alias?: unknown;
              probe?: unknown;
              lines?: unknown;
              command?: unknown;
            };
            const probeOk =
              call.probe === 'health' ||
              call.probe === 'log-tail' ||
              call.probe === 'list' ||
              (call.probe === 'command' &&
                typeof call.command === 'string' &&
                call.command.length >= 1 &&
                call.command.length <= 500);
            if (
              (call.probe !== 'list' && typeof call.alias !== 'string') ||
              !probeOk ||
              (call.lines !== undefined &&
                (typeof call.lines !== 'number' || call.lines < 1 || call.lines > 200))
            ) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'unsupported_action' }));
              return;
            }
            // Revalidate live ownership at the effect point
            // (09.1a4.3): a released lease must never execute
            // an SSH probe from a stale chat turn.
            if (this.options.ownershipCheck && !this.options.ownershipCheck()) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'policy_denied' }));
              return;
            }
            const runSsh = async (preApproved: boolean) =>
              this.options.sshProbe!({
                alias: typeof call.alias === 'string' ? call.alias : '',
                probe: call.probe as 'health' | 'log-tail' | 'command' | 'list',
                lines: typeof call.lines === 'number' ? call.lines : undefined,
                command: typeof call.command === 'string' ? call.command : undefined,
                ...(preApproved ? { preApproved: true } : {}),
              });
            const sshErrorBody = (error: unknown) => ({
              allow: false,
              reason: error instanceof SshError ? error.code : 'probe_failed',
              ...(error instanceof SshError && error.detail ? { detail: error.detail } : {}),
            });
            // One decision, one effect: if the pre-tool gate
            // already consumed a one-use grant for this exact
            // toolCallId, reuse it here exactly once instead of
            // re-evaluating (the grant is gone) and emitting a
            // second approval request. A digest mismatch or
            // stale record denies without a second wait.
            if (
              call.probe === 'command' &&
              typeof call.toolCallId === 'string' &&
              this.options.toolGate
            ) {
              const sshRunId = [...this.activeRun.keys()][0];
              const recordKey = `${sshRunId ?? ''}:${call.toolCallId}`;
              const record = this.approvedToolExecutions.get(recordKey);
              if (record) {
                this.approvedToolExecutions.delete(recordKey);
                const sshArgs: Record<string, unknown> = {
                  alias: call.alias,
                  probe: 'command',
                  command: call.command,
                };
                if (typeof call.lines === 'number') sshArgs['lines'] = call.lines;
                const matches =
                  Date.now() <= record.expiresAt &&
                  record.digest ===
                    toolCallDigest({
                      name: 'ssh-diagnostic',
                      args: sshArgs,
                    });
                if (!matches) {
                  res.writeHead(200, { 'content-type': 'application/json' });
                  res.end(JSON.stringify({ allow: false, reason: 'grant-invalid' }));
                  return;
                }
                try {
                  const result = await runSsh(true);
                  res.writeHead(200, { 'content-type': 'application/json' });
                  res.end(JSON.stringify({ allow: true, output: result.output }));
                } catch (error) {
                  res.writeHead(200, { 'content-type': 'application/json' });
                  res.end(JSON.stringify(sshErrorBody(error)));
                }
                return;
              }
            }
            try {
              const result = await runSsh(false);
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: true, output: result.output }));
              return;
            } catch (error) {
              // Read-only, health, log-tail, list and
              // exact-approved commands already ran (or
              // failed for a real reason). Only
              // approval_required enters the grant wait.
              if (!(error instanceof SshError) || error.code !== 'approval_required') {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify(sshErrorBody(error)));
                return;
              }
            }
            // Non-read-only command without a declaration
            // entry: wait for a one-use exact-action grant
            // bound to the active run (R.23), then retry once.
            if (!this.options.toolGate) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'approval_unavailable' }));
              return;
            }
            const toolCall = {
              toolCallId: 'ssh-diagnostic',
              name: 'ssh-diagnostic',
              args: { alias: call.alias, probe: 'command', command: call.command },
            };
            const runId = [...this.activeRun.keys()][0];
            const epoch = runId ? this.activeRun.get(runId)?.epoch : undefined;
            if (this.options.toolGate.evaluate(toolCall, runId, epoch).verdict === 'allow') {
              // A grant was already consumed by evaluate.
              try {
                const result = await runSsh(true);
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ allow: true, output: result.output }));
              } catch (error) {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify(sshErrorBody(error)));
              }
              return;
            }
            if (!runId) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'approval_required' }));
              return;
            }
            const denialKey = `${runId}:${toolCallDigest(toolCall)}`;
            const priorDenials = this.denialCounts.get(denialKey) ?? 0;
            if (priorDenials >= 2) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'repeated-denial' }));
              return;
            }
            this.denialCounts.set(denialKey, priorDenials + 1);
            this.emit(
              { type: 'run.approval_requested', tool: toolCall.name, args: toolCall.args },
              runId,
              epoch,
            );
            const deadline = Date.now() + (this.options.approvalTimeoutMs ?? 120_000);
            let granted = false;
            while (Date.now() < deadline) {
              if (this.options.ownershipCheck && !this.options.ownershipCheck()) break;
              await new Promise((resolve) => setTimeout(resolve, 250));
              if (!this.activeRun.get(runId) || this.activeRun.get(runId)?.cancelling) break;
              if (this.options.toolGate.isDeniedCall(toolCall, runId, epoch)) break;
              if (this.options.toolGate.evaluate(toolCall, runId, epoch).verdict === 'allow') {
                granted = true;
                break;
              }
            }
            if (!granted) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'approval_required' }));
              return;
            }
            try {
              const result = await runSsh(true);
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: true, output: result.output }));
            } catch (error) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify(sshErrorBody(error)));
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
            if (first.reason === 'grant' && runId) {
              this.approvedToolExecutions.set(`${runId}:${toolCall.toolCallId}`, {
                digest: toolCallDigest(toolCall),
                expiresAt: Date.now() + (this.options.approvalTimeoutMs ?? 120_000),
              });
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ allow: true }));
            return;
          }
          // Denied but potentially approvable: request a durable
          // operator approval and hold the blocking call until a
          // one-use grant for the exact action arrives (04.9e7b).
          // Credential-path denies never wait.
          if (first.reason === 'grant-invalid' && runId) {
            const denialKey = `${runId}:${toolCallDigest(toolCall)}`;
            const priorDenials = this.denialCounts.get(denialKey) ?? 0;
            if (priorDenials >= 2) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ allow: false, reason: 'repeated-denial' }));
              return;
            }
            this.denialCounts.set(denialKey, priorDenials + 1);
            this.emit(
              {
                type: 'run.approval_requested',
                tool: toolCall.name,
                args: toolCall.args,
              },
              runId,
              epoch,
            );
            const deadline = Date.now() + (this.options.approvalTimeoutMs ?? 120_000);
            while (Date.now() < deadline) {
              if (this.options.ownershipCheck && !this.options.ownershipCheck()) break;
              await new Promise((resolve) => setTimeout(resolve, 250));
              if (!this.activeRun.get(runId) || this.activeRun.get(runId)?.cancelling) break;
              // An explicit operator denial releases the wait
              // immediately instead of polling until expiry.
              if (this.options.toolGate!.isDeniedCall(toolCall, runId, epoch)) break;
              const decision = this.options.toolGate!.evaluate(toolCall, runId, epoch);
              if (decision.verdict === 'allow') {
                this.denialCounts.delete(denialKey);
                if (decision.reason === 'grant') {
                  this.approvedToolExecutions.set(`${runId}:${toolCall.toolCallId}`, {
                    digest: toolCallDigest(toolCall),
                    expiresAt: Date.now() + (this.options.approvalTimeoutMs ?? 120_000),
                  });
                }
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
          cwd: this.spawnCwd,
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
            // Pi-hole skill credentials (worker only, compose.native.yaml):
            // the skill merges PIHOLE_* from the process environment with
            // top precedence, and its bash tool inherits this child env.
            // Forward exactly these three names; never pass through
            // the worker's whole environment.
            ...(process.env['PIHOLE_BASE_URL']
              ? { PIHOLE_BASE_URL: process.env['PIHOLE_BASE_URL'] }
              : {}),
            ...(process.env['PIHOLE_APP_PASSWORD']
              ? { PIHOLE_APP_PASSWORD: process.env['PIHOLE_APP_PASSWORD'] }
              : {}),
            ...(process.env['PIHOLE_INSECURE_TLS']
              ? { PIHOLE_INSECURE_TLS: process.env['PIHOLE_INSECURE_TLS'] }
              : {}),
            ...(this.options.extensionEnv ?? {}),
            ...(this.options.toolGate && gatePort
              ? {
                  ARGUS_TOOL_GATE_URL: `http://127.0.0.1:${gatePort}/gate`,
                  ARGUS_TOOL_GATE_TOKEN: this.gateToken,
                }
              : {}),
            // Test seam: fake-Pi command log (worker tests only).
            ...(process.env['FAKE_PI_LOG'] ? { FAKE_PI_LOG: process.env['FAKE_PI_LOG'] } : {}),
            ...(process.env['FAKE_PI_SESSION_DIR']
              ? { FAKE_PI_SESSION_DIR: process.env['FAKE_PI_SESSION_DIR'] }
              : {}),
            ...(process.env['FAKE_PI_ENV_DUMP']
              ? { FAKE_PI_ENV_DUMP: process.env['FAKE_PI_ENV_DUMP'] }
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
        this.activeSessionId = null;
        this.activeSessionUnsaved = false;
        this.handleExit();
        for (const listener of this.exitListeners) listener();
      });
      await this.refreshActiveSession(timeoutMs);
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

  /** Record Pi's currently active session from get_state.
   *  Unsaved means Pi reports the id but no session file
   *  exists for it yet (first turn not flushed). */
  private async refreshActiveSession(timeoutMs = 10_000): Promise<string | null> {
    const state = await this.request<{ sessionId?: string }>({ type: 'get_state' }, timeoutMs);
    if (typeof state.sessionId === 'string' && state.sessionId) {
      this.activeSessionId = state.sessionId;
      this.activeSessionUnsaved = this.sessionFileFor(state.sessionId) === null;
      return state.sessionId;
    }
    this.activeSessionId = null;
    this.activeSessionUnsaved = false;
    return null;
  }

  /** True when sessionId is the worker's verified active unsaved
   *  session and Pi still reports it on a fresh get_state. */
  private async isActiveUnsavedSession(sessionId: string): Promise<boolean> {
    if (!this.activeSessionUnsaved || this.activeSessionId !== sessionId) return false;
    return (await this.refreshActiveSession()) === sessionId;
  }

  getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  /** Resolve a model request to an exact provider/id pair.
   *  Explicit provider wins verbatim; otherwise exact catalog
   *  ID, then legacy provider/id, then defaultProvider + full ID. */
  private resolveModel(
    provider: string | undefined,
    modelId: string,
  ): { provider: string; modelId: string } | null {
    if (provider) return { provider, modelId };
    const catalog = loadProfileModelCatalog(
      this.options.agentDir,
      this.options.endpointAllowlist ?? [],
    );
    if (catalog.fromProfile && catalog.models.length > 0) {
      const resolved = resolveModelReference(catalog, undefined, modelId);
      if (resolved) return resolved;
      // Exact ID present under multiple providers is ambiguous;
      // a catalog miss with a default provider still lets Pi
      // reject visibly rather than guessing a split.
      if (!catalog.models.some((m) => m.id === modelId) && this.options.defaultProvider) {
        return { provider: this.options.defaultProvider, modelId };
      }
      return null;
    }
    if (this.options.defaultProvider) {
      return { provider: this.options.defaultProvider, modelId };
    }
    // No profile catalog and no default provider: legacy
    // 'provider/id' encoding is the only remaining signal.
    const slash = modelId.indexOf('/');
    return slash > 0
      ? { provider: modelId.slice(0, slash), modelId: modelId.slice(slash + 1) }
      : null;
  }

  /** Once the first prompt flushes a session file, the active
   *  session is no longer unsaved. Reconcile that flag from the
   *  filesystem instead of reload-switching on the next turn. */
  private reconcileActiveUnsaved(): void {
    if (
      this.activeSessionUnsaved &&
      this.activeSessionId &&
      this.sessionFileFor(this.activeSessionId)
    ) {
      this.activeSessionUnsaved = false;
    }
  }

  private sessionHeaderCwd(sessionId: string): string | null {
    const file = this.sessionFileFor(sessionId);
    if (!file) return null;
    const header = readSessionHeader(file);
    return typeof header?.cwd === 'string' ? header.cwd : null;
  }

  async submitTurn(turn: WorkerTurn): Promise<SubmitOutcome> {
    if (!this.child) throw new Error('pi process is not running');
    if (this.activeRun.size > 0) throw new Error('a pi turn is already active');
    this.reconcileActiveUnsaved();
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
          // Already on this session: a switch_session reloads
          // the session and rebuilds the provider prefix, which
          // defeats local prompt-cache reuse (measured
          // cacheRead 288 vs 9433 across turns). Skip it.
          if (this.activeSessionId === turn.sessionId && !this.activeSessionUnsaved) {
            // Header cwd was validated above; prompt directly.
          } else {
            const data = await this.request<{ cancelled?: boolean }>({
              type: 'switch_session',
              sessionPath: file,
            });
            if (data.cancelled) throw new Error('session switch cancelled');
            this.activeSessionId = turn.sessionId;
            this.activeSessionUnsaved = false;
          }
        } else if (await this.isActiveUnsavedSession(turn.sessionId)) {
          // First turn on a just-created session: Pi has no
          // file yet, but this id is its verified active
          // session, so prompt directly — Pi flushes the
          // file on the first message. Never substitute
          // another session's context.
        } else {
          // A requested session id that resolves to no file and
          // is not the active unsaved session is a rejection,
          // never a silent new session (09.1a4).
          throw new Error('requested session not found');
        }
      } else {
        const data = await this.request<{ cancelled?: boolean }>({ type: 'new_session' });
        if (data.cancelled) throw new Error('new session cancelled');
        await this.refreshActiveSession();
      }
      // Probe current model/thinking first: re-sending
      // set_model/set_thinking_level for an unchanged pair
      // writes redundant entries and rebuilds the provider
      // prefix, defeating local prompt-cache reuse. Pi can
      // reset the thinking level when changing model, so the
      // level is re-applied whenever the model actually
      // changed (its RPC command takes `level`; the stored
      // entry uses `thinkingLevel`).
      const before = await this.request<{
        model?: { provider?: string; id?: string };
        thinkingLevel?: string;
      }>({ type: 'get_state' });
      let modelChanged = false;
      if (turn.modelId) {
        const resolved = this.resolveModel(turn.provider, turn.modelId);
        if (!resolved) throw new Error('model cannot be resolved to a provider and model id');
        if (before.model?.provider !== resolved.provider || before.model?.id !== resolved.modelId) {
          await this.request({
            type: 'set_model',
            provider: resolved.provider,
            modelId: resolved.modelId,
          });
          modelChanged = true;
        }
      }
      if (turn.thinkingLevel && (modelChanged || before.thinkingLevel !== turn.thinkingLevel)) {
        await this.request({ type: 'set_thinking_level', level: turn.thinkingLevel });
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
        this.activeSessionId = state.sessionId;
        // Still unsaved until the prompt below flushes the file.
        this.activeSessionUnsaved = this.sessionFileFor(state.sessionId) === null;
      }
      // Fail closed: the profile catalog (when readable) is
      // authoritative; the legacy env allowlist applies only
      // without a catalog. A missing session model is never a pass.
      if (this.options.endpointAllowlist && state.model) {
        const baseUrl = (state.model.baseUrl ?? '').replace(/\/+$/, '');
        const allowed = this.options.endpointAllowlist.some(
          (endpoint) => endpoint.replace(/\/+$/, '') === baseUrl,
        );
        if (!allowed) throw new Error('session model endpoint is not in the local allowlist');
      }
      const catalog = loadProfileModelCatalog(
        this.options.agentDir,
        this.options.endpointAllowlist ?? [],
      );
      if (catalog.fromProfile && catalog.models.length > 0) {
        if (!state.model) throw new Error('session model is unknown; refusing to prompt');
        if (!modelInCatalog(catalog, state.model.provider, state.model.id)) {
          throw new Error('session model is not in the local profile catalog');
        }
        // With a profile catalog the endpoint-filtered catalog is
        // authoritative (runtime.ts); the legacy env model list is
        // only a fallback for profiles without models.json, so it
        // must not block other catalog models here.
      } else if (this.options.modelAllowlist) {
        if (!state.model) {
          throw new Error('session model is unknown; refusing to prompt');
        }
        if (state.model) {
          const candidates = [
            `${state.model.provider ?? ''}/${state.model.id ?? ''}`,
            state.model.id ?? '',
          ];
          if (!candidates.some((c) => c && this.options.modelAllowlist!.includes(c))) {
            throw new Error('session model is not in the local allowlist');
          }
        }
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
        ...(turn.images?.length ? { images: turn.images } : {}),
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
    const run = this.activeRun.get(runId);
    if (!run || run.cancelling) return;
    run.cancelling = true;
    // Clear queued steering/follow-up first so nothing starts
    // after the abort, then abort the run itself. If this run was
    // already superseded while clear_queue was in flight, do not
    // abort the newer run sharing the Pi process.
    void this.request({ type: 'clear_queue' }, 2_000)
      .catch(() => undefined)
      .then(() => {
        if (this.activeRun.has(runId)) this.send({ type: 'abort' });
      });
  }

  /** Clear Pi's pending queue for a run (04.9e4). */
  /** Create a fresh Pi session and return the Pi-issued id.
   *  With a cwd different from the current spawn cwd, Pi is
   *  restarted in that directory first (Pi sessions take the
   *  process cwd); the session file persists across restarts. */
  async newSession(cwd?: string): Promise<{ sessionId: string }> {
    if (cwd && cwd !== this.spawnCwd) {
      if (this.options.allowedCwds?.length && !validateSessionCwd(cwd, this.options.allowedCwds)) {
        throw new Error('session cwd is outside allowed project roots');
      }
      if (this.activeRun.size > 0) throw new Error('cannot change cwd during an active turn');
      await this.stopAndWait();
      this.spawnCwd = cwd;
      await this.ensureReady(10_000);
    }
    if (!this.child) throw new Error('pi process is not running');
    const data = await this.request<{ cancelled?: boolean }>({ type: 'new_session' });
    if (data.cancelled) throw new Error('new session cancelled');
    const sessionId = await this.refreshActiveSession();
    if (!sessionId) throw new Error('pi did not report a session id');
    return { sessionId };
  }

  /** Switch the Pi process to a stored session file. A file-less
   *  id is accepted only when it is the verified active unsaved
   *  session; anything else rejects instead of silently acting
   *  on whatever session Pi currently has loaded. */
  private async switchToSession(sessionId: string): Promise<void> {
    if (!sessionId || sessionId === 'pending') return;
    this.reconcileActiveUnsaved();
    // Already active: switching reloads the session and
    // rebuilds the provider prefix; background reads/commands
    // must not disturb the warm session (R.25).
    if (this.activeSessionId === sessionId && !this.activeSessionUnsaved) return;
    const file = this.sessionFileFor(sessionId);
    if (file) {
      const data = await this.request<{ cancelled?: boolean }>({
        type: 'switch_session',
        sessionPath: file,
      });
      if (data.cancelled) throw new Error('session switch cancelled');
      this.activeSessionId = sessionId;
      this.activeSessionUnsaved = false;
      return;
    }
    if (await this.isActiveUnsavedSession(sessionId)) return;
    throw new Error('requested session not found');
  }

  /** Named session commands mapped onto Pi RPC. Unknown or
   *  RPC-unsupported commands reject; nothing is simulated. */
  async sessionCommand(sessionId: string, command: Record<string, unknown>): Promise<unknown> {
    if (!this.child) throw new Error('pi process is not running');
    const type = String(command['type'] ?? '');
    const str = (key: string): string | undefined =>
      typeof command[key] === 'string' ? (command[key] as string) : undefined;
    switch (type) {
      case 'get_state': {
        // Passive read: only the active session is live in Pi.
        // Answering for another session from the file must not
        // switch Pi (that reloads the session and rebuilds the
        // provider prefix, invalidating the warm cache).
        if (this.activeSessionId !== sessionId) {
          const snapshot = readInactiveSessionSnapshot(this.options.sessionDir, sessionId);
          if (!snapshot) throw new Error('requested session not found');
          return { ...snapshot };
        }
        return this.request({ type: 'get_state' });
      }
      case 'get_stats':
      case 'get_session_stats': {
        if (this.activeSessionId !== sessionId) {
          const snapshot = readInactiveSessionSnapshot(this.options.sessionDir, sessionId);
          if (!snapshot) throw new Error('requested session not found');
          // Honest inactive stats: counts from the file only.
          // No contextUsage key — live usage is unknown here,
          // and callers must not overwrite the active session's
          // usage with an invented value.
          return {
            sessionId: snapshot.sessionId,
            active: false,
            passive: true,
            entryCount: snapshot.entryCount,
            messageCount: snapshot.messageCount,
            compactionCount: snapshot.compactionCount,
          };
        }
        return this.request({ type: 'get_session_stats' });
      }
      case 'get_commands': {
        // Passive: slash completion must not switch Pi. Commands
        // are cwd-scoped, so only answer from the live session
        // or a cached result proven to share the requested
        // session's cwd; never another project's commands.
        if (this.activeSessionId === sessionId) {
          const result = await this.request<{ commands?: unknown }>({ type: 'get_commands' });
          this.commandsCache = {
            sessionId,
            cwd: this.sessionHeaderCwd(sessionId),
            commands: result.commands ?? result,
          };
          return result;
        }
        const requestedCwd = this.sessionHeaderCwd(sessionId);
        if (this.commandsCache?.cwd && requestedCwd && this.commandsCache.cwd === requestedCwd) {
          return { commands: this.commandsCache.commands };
        }
        throw new Error('commands unavailable for inactive session');
      }
      case 'get_tree':
        await this.switchToSession(sessionId);
        return this.request({ type: 'get_tree' });
      case 'get_entries':
        await this.switchToSession(sessionId);
        return this.request({
          type: 'get_entries',
          ...(str('since') ? { since: str('since') } : {}),
        });
      case 'get_messages':
        await this.switchToSession(sessionId);
        return this.request({ type: 'get_messages' });
      case 'get_last_assistant_text':
        await this.switchToSession(sessionId);
        return this.request({ type: 'get_last_assistant_text' });
      case 'get_available_models':
        return this.request({ type: 'get_available_models' });
      case 'get_available_thinking_levels':
        return this.request({ type: 'get_available_thinking_levels' });
      case 'set_model': {
        await this.switchToSession(sessionId);
        const modelId = str('modelId') ?? '';
        if (!modelId) throw new Error('set_model requires modelId');
        const resolved = this.resolveModel(str('provider'), modelId);
        if (!resolved) throw new Error('set_model requires a resolvable provider/model');
        return this.request({
          type: 'set_model',
          provider: resolved.provider,
          modelId: resolved.modelId,
        });
      }
      case 'cycle_model':
        await this.switchToSession(sessionId);
        return this.request({ type: 'cycle_model' });
      case 'set_thinking_level': {
        await this.switchToSession(sessionId);
        const level = str('level');
        if (!level) throw new Error('set_thinking_level requires a level');
        await this.request({ type: 'set_thinking_level', level });
        return { ok: true, level };
      }
      case 'cycle_thinking_level':
        await this.switchToSession(sessionId);
        return this.request({ type: 'cycle_thinking_level' });
      case 'set_steering_mode': {
        const mode = str('mode');
        if (!mode) throw new Error('set_steering_mode requires a mode');
        await this.request({ type: 'set_steering_mode', mode });
        return { ok: true, mode };
      }
      case 'set_follow_up_mode': {
        const mode = str('mode');
        if (!mode) throw new Error('set_follow_up_mode requires a mode');
        await this.request({ type: 'set_follow_up_mode', mode });
        return { ok: true, mode };
      }
      case 'set_auto_compaction': {
        if (typeof command['enabled'] !== 'boolean')
          throw new Error('set_auto_compaction requires enabled');
        await this.request({ type: 'set_auto_compaction', enabled: command['enabled'] });
        return { ok: true, enabled: command['enabled'] };
      }
      case 'set_auto_retry': {
        if (typeof command['enabled'] !== 'boolean')
          throw new Error('set_auto_retry requires enabled');
        await this.request({ type: 'set_auto_retry', enabled: command['enabled'] });
        return { ok: true, enabled: command['enabled'] };
      }
      case 'abort_retry':
        await this.request({ type: 'abort_retry' });
        return { ok: true };
      case 'abort_bash':
        await this.request({ type: 'abort_bash' });
        return { ok: true };
      case 'abort':
        await this.request({ type: 'clear_queue' }, 2_000).catch(() => undefined);
        await this.request({ type: 'abort' }, 2_000).catch(() => undefined);
        return { ok: true };
      case 'clear_queue':
        return this.request({ type: 'clear_queue' });
      case 'compact': {
        await this.switchToSession(sessionId);
        // Summary generation is a full model call over the
        // active context; the generic 10s RPC timeout would
        // falsely report it as failed. Use a long, bounded
        // wait and let Stop/abort_compaction cancel it.
        return this.request(
          {
            type: 'compact',
            ...(str('customInstructions') ? { customInstructions: str('customInstructions') } : {}),
          },
          300_000,
        );
      }
      case 'steer':
      case 'follow_up':
      case 'follow-up': {
        const message = str('message') ?? str('prompt') ?? '';
        if (!message) throw new Error(`${type} requires a message`);
        await this.switchToSession(sessionId);
        const images = Array.isArray(command['images']) ? command['images'] : undefined;
        return this.request({
          type: type === 'steer' ? 'steer' : 'follow_up',
          message,
          ...(images?.length ? { images } : {}),
        });
      }
      case 'set_session_name': {
        const name = str('name');
        if (!name) throw new Error('set_session_name requires a name');
        await this.switchToSession(sessionId);
        await this.request({ type: 'set_session_name', name });
        return { ok: true, name };
      }
      case 'new_session':
        return this.newSession(str('cwd'));
      case 'navigate_tree': {
        const entryId = str('entryId') ?? str('targetId');
        if (!entryId) throw new Error('navigate_tree requires entryId');
        await this.switchToSession(sessionId);
        // Actually move Pi's leaf: a membership check alone
        // leaves the next prompt on the old branch (P.4b).
        const data = await this.request<{
          leafId?: string | null;
          cancelled?: boolean;
        }>({ type: 'navigate_tree', targetId: entryId });
        if (data.cancelled) throw new Error('navigate_tree cancelled');
        if (typeof data.leafId === 'string' && data.leafId !== entryId) {
          // Pi resolved to a different leaf (e.g. a childless
          // target with no entry); report what actually happened.
          return { leafId: data.leafId, entryId, navigated: true };
        }
        return { leafId: data.leafId ?? entryId, entryId, navigated: true };
      }
      case 'get_tools': {
        const defaultTools = readDefaultTools(this.options.agentDir);
        return {
          tools: BUILTIN_TOOLS.map((tool) => ({
            ...tool,
            active: defaultTools ? defaultTools.includes(tool.name) : true,
          })),
          ...(defaultTools ? { defaultTools } : {}),
        };
      }
      case 'set_tools': {
        const toolNames = command['toolNames'];
        if (toolNames === undefined) {
          // Retract the pin: Pi resolves settings.json defaults again.
          clearDefaultTools(this.options.agentDir);
          return { ok: true, persisted: true, appliedOnNextStart: true, toolNames: undefined };
        }
        if (!Array.isArray(toolNames) || toolNames.some((t) => typeof t !== 'string')) {
          throw new Error('set_tools requires a toolNames string array');
        }
        writeDefaultTools(this.options.agentDir, toolNames as string[]);
        return {
          ok: true,
          persisted: true,
          appliedOnNextStart: true,
          toolNames,
        };
      }
      case 'set_enabled_models': {
        const patterns = command['patterns'];
        if (!Array.isArray(patterns) || patterns.some((p) => typeof p !== 'string')) {
          throw new Error('set_enabled_models requires a patterns string array');
        }
        writeEnabledModels(
          this.options.agentDir,
          (patterns as string[])
            .slice(0, 200)
            .map((p) => p.trim())
            .filter(Boolean),
        );
        return {
          ok: true,
          persisted: true,
          appliedOnNextStart: true,
          patterns: readSettings(this.options.agentDir)['enabledModels'] ?? [],
        };
      }
      case 'abort_compaction': {
        // Cancellation must reach the session Pi actually has
        // loaded; switching to a different session to abort
        // would disturb an in-flight turn. Inactive sessions
        // have no live compaction to cancel.
        if (this.activeSessionId !== sessionId) return { aborted: false };
        const state = await this.request<{ isCompacting?: boolean }>({ type: 'get_state' });
        if (!state.isCompacting) return { aborted: false };
        // Surface RPC failure instead of claiming an abort.
        await this.request({ type: 'abort' }, 2_000);
        return { aborted: true };
      }
      case 'reload': {
        if (this.activeRun.size > 0) throw new Error('cannot reload during an active turn');
        await this.stopAndWait();
        await this.ensureReady(10_000);
        if (sessionId) await this.switchToSession(sessionId);
        return { ok: true, reloaded: true };
      }
      case 'extension_ui_response': {
        const id = str('id');
        if (!id) throw new Error('extension_ui_response requires an id');
        const { type: _type, id: _id, ...rest } = command;
        this.send({ type: 'extension_ui_response', id, ...rest });
        return { ok: true, sent: true };
      }
      case 'extension_ui_input':
        throw new Error('extension_ui_input is not supported in Pi RPC mode');
      case 'bash': {
        // Operator-typed shell command in the session (donor `!`);
        // Pi records the result in the session file. Agent-driven
        // bash still goes through the gated tool loop.
        const commandText = str('command');
        if (!commandText) throw new Error('bash requires a command');
        await this.switchToSession(sessionId);
        return this.request({
          type: 'bash',
          command: commandText,
          excludeFromContext: command['excludeFromContext'] === true,
        });
      }
      case 'export_html':
        throw new Error('export_html writes a host path and is not available in Argus');
      default:
        throw new Error(`unknown session command: ${type}`);
    }
  }

  clearQueue(runId: string): void {
    if (!this.activeRun.has(runId)) return;
    void this.request({ type: 'clear_queue' }, 2_000).catch(() => undefined);
  }

  stop(): void {
    this.commandsCache = null;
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

  /** Stop the child and resolve when it has exited (for cwd
   *  restarts and reload, which must not race a live process). */
  async stopAndWait(): Promise<void> {
    this.activeSessionId = null;
    this.activeSessionUnsaved = false;
    this.gateServer?.close();
    this.gateServer = null;
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
      }, 2_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill('SIGTERM');
    });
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
        content?: string;
        contentIndex?: number;
        toolCall?: { id?: string; name?: string; arguments?: unknown };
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
    const indexField =
      typeof ame?.contentIndex === 'number' ? { contentIndex: ame.contentIndex } : {};
    if (value.type === 'message_start') {
      // Round boundary: Pi restarts content indices at zero for
      // each assistant message, so the browser must flush the
      // previous round before deltas reuse its indices.
      this.emit({ type: 'run.message_start' }, runId);
    } else if (value.type === 'message_end') {
      // Per-round usage is authoritative on the completed
      // message; forward it so the control plane can count
      // each assistant round exactly once (R.18).
      const rawUsage = (value as { message?: { usage?: unknown } }).message?.usage;
      const usage =
        rawUsage && typeof rawUsage === 'object' && !Array.isArray(rawUsage)
          ? numericUsage(rawUsage as Record<string, unknown>)
          : undefined;
      this.emit(usage ? { type: 'run.message_end', usage } : { type: 'run.message_end' }, runId);
    } else if (value.type === 'message_update' && ame?.type === 'thinking_start') {
      // Thinking is a live stream for the browser only: it is
      // emitted as run.thinking, never as run.delta/task output.
      this.emit({ type: 'run.thinking', phase: 'start', ...indexField }, runId);
    } else if (value.type === 'message_update' && ame?.type === 'thinking_delta' && ame.delta) {
      this.emit({ type: 'run.thinking', phase: 'delta', text: ame.delta, ...indexField }, runId);
    } else if (value.type === 'message_update' && ame?.type === 'thinking_end') {
      this.emit(
        { type: 'run.thinking', phase: 'end', text: ame.content ?? '', ...indexField },
        runId,
      );
    } else if (value.type === 'message_update' && ame?.type === 'text_start') {
      this.emit({ type: 'run.delta', phase: 'start', ...indexField }, runId);
    } else if (value.type === 'message_update' && ame?.type === 'text_delta' && ame.delta) {
      this.emit({ type: 'run.delta', phase: 'delta', text: ame.delta, ...indexField }, runId);
    } else if (value.type === 'message_update' && ame?.type === 'text_end') {
      this.emit({ type: 'run.delta', phase: 'end', text: ame.content ?? '', ...indexField }, runId);
    } else if (value.type === 'message_update' && ame?.type === 'toolcall_delta' && ame.delta) {
      this.emit(
        {
          type: 'run.toolcall',
          toolCallId: ame.id ?? '',
          toolName: ame.toolName ?? '',
          phase: 'delta',
          delta: ame.delta,
          ...indexField,
        },
        runId,
      );
    } else if (value.type === 'message_update' && ame?.type === 'toolcall_end') {
      // Pi 1.12 carries the completed call on `toolCall`, not
      // flat id/args fields; fall back to those only for fixtures
      // that still emit them.
      this.emit(
        {
          type: 'run.toolcall',
          toolCallId: ame.toolCall?.id ?? ame.id ?? '',
          toolName: ame.toolCall?.name ?? ame.toolName ?? '',
          phase: 'end',
          args: ame.toolCall?.arguments ?? ame.args ?? {},
          ...indexField,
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
          ...indexField,
        },
        runId,
      );
    } else if (value.type === 'agent_settled') {
      const epoch = this.activeRun.get(runId)?.epoch;
      this.activeRun.delete(runId);
      for (const key of this.denialCounts.keys()) {
        if (key.startsWith(`${runId}:`)) this.denialCounts.delete(key);
      }
      this.emit({ type: 'run.done' }, runId, epoch);
    }
  }
}
