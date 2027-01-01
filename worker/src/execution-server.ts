import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import {
  LIMITS,
  PROTOCOL_VERSION,
  RunnerRequestSchema,
  envelopeExceedsLimit,
  type RunEvent,
} from '@argus/runner-protocol';
import type { WorkerConfig } from './config.js';
import { CommandJournal } from './command-journal.js';
import { WorkerArtifactStager } from './artifact-transfer.js';
import type { PiProcess } from './pi-process.js';
import { forkSessionFileAt } from './session-fork.js';
import {
  archiveSessionFile,
  discoverArchivedSessionIds,
  discoverSessionRows,
  hasArchivedSessionFile,
} from './session-discovery.js';
import { searchSessionHistory } from './session-search.js';
import { writeEnabledModels } from './pi-rpc.js';
import { readSessionHistory } from './session-history.js';
import { discoverResources } from './resource-service.js';
import { loadProfileModelCatalog, modelInCatalog } from './profile-models.js';
import { generateSessionTitle } from './title-generation.js';
import { MemoryService } from './memory-service.js';
import type { FileService } from './file-service.js';
import { GitServiceError } from './git-service.js';
import type { GitService } from './git-service.js';
import type { TerminalManager } from './terminal.js';
import type { MediaStaging } from './media-staging.js';

export interface ExecutionServerConfig extends WorkerConfig {
  readonly certFile?: string;
  readonly keyFile?: string;
  readonly allowedClientFingerprints: readonly string[];
  readonly journalDir: string;
  readonly artifactDir?: string;
  /** Verified ownership lease, re-checked at effect time with the request epoch. */
  readonly leaseCheck?: (expectedEpoch?: number) => boolean;
  /** Legacy local model allowlist; used only when the profile
   *  has no readable models.json catalog (P.1). */
  readonly modelAllowlist?: readonly string[];
  /** Local provider endpoints; filters the profile model catalog. */
  readonly allowedEndpoints?: readonly string[];
  /** Drain and fully close Pi on a shutdown command (04.9e2).
   *  The control plane waits for this acknowledgment before
   *  releasing profile ownership. */
  readonly onShutdown?: () => Promise<void>;
  /** Structured SSH probe handler (09.0b, R.23). */
  readonly sshProbe?: (request: {
    alias: string;
    probe: 'health' | 'log-tail' | 'command' | 'list';
    lines?: number;
    command?: string;
    preApproved?: boolean;
  }) => Promise<{ output: string }>;
  /** Shared pi-memory markdown directory (<agentDir>/memory). */
  readonly memoryDir?: string;
  /** Browser file browsing over allowed roots (06.1); mutations
   *  are approval-gated inside the service. */
  readonly fileService?: FileService;
  /** Operator-only manual terminals (06.3). */
  readonly terminalManager?: TerminalManager;
  /** Staged media store (06.2). */
  readonly mediaStaging?: MediaStaging;
  /** Worker git service (06.4); reads are free, mutations
   *  approval-gated inside the service. */
  readonly gitService?: GitService;
  /** One-use tool grants installed by grant commands (04.9e4). */
  readonly grants?: {
    add(input: {
      runId: string;
      tool: string;
      args: unknown;
      epoch: number;
      expiresAt: number;
    }): void;
    recordDenial?(input: {
      runId: string;
      tool: string;
      args: unknown;
      epoch: number;
      expiresAt: number;
    }): void;
  };
}

function peerFingerprint(req: IncomingMessage): string | null {
  const socket = req.socket as {
    getPeerCertificate?: () => { fingerprint256?: string } | undefined;
  };
  const cert = socket.getPeerCertificate?.();
  if (!cert?.fingerprint256) return null;
  return cert.fingerprint256.replace(/:/g, '').toLowerCase();
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > LIMITS.maxEnvelopeBytes) {
        reject(new Error('request body exceeds limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Worker execution server (task 03.5, composed in 04.9b). HTTPS with client-cert
 * fingerprint allowlist when TLS material is configured; plain
 * HTTP only for local tests with no material. Dispatch validates
 * typed runner requests, journals before any effect, routes the
 * real prompt/session data to the Pi process, and spools events
 * for the relay to fetch. No bridge/API access exists in this
 * process.
 */
export function createExecutionServer(config: ExecutionServerConfig, pi: PiProcess): Server {
  // mTLS is mandatory when TLS material is present: an empty
  // allowlist would make the fingerprint check vacuous.
  if ((config.certFile || config.keyFile) && config.allowedClientFingerprints.length === 0) {
    throw new Error('TLS execution server requires a non-empty client fingerprint allowlist');
  }
  if ((config.certFile && !config.keyFile) || (!config.certFile && config.keyFile)) {
    throw new Error('TLS execution server requires both certFile and keyFile');
  }
  const journal = new CommandJournal(config.journalDir);
  const artifacts = new WorkerArtifactStager(config.artifactDir ?? '/var/lib/argus/artifacts');
  const spool = new Map<string, RunEvent[]>();
  pi.onEvent((event) => {
    const list = spool.get(event.runId) ?? [];
    list.push(event);
    spool.set(event.runId, list);
  });

  const leaseHeld = (epoch?: number): boolean => !config.leaseCheck || config.leaseCheck(epoch);

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (config.allowedClientFingerprints.length > 0) {
      const fingerprint = peerFingerprint(req);
      if (!fingerprint || !config.allowedClientFingerprints.includes(fingerprint)) {
        sendJson(res, 401, { error: 'client identity not allowed' });
        return;
      }
    }
    const path = req.url?.split('?')[0] ?? '/';
    if (req.method === 'GET' && path === '/health') {
      sendJson(res, 200, { ok: true, workerId: config.workerId });
      return;
    }
    if (req.method === 'POST' && path === '/heartbeat') {
      sendJson(res, 200, { ok: true, workerId: config.workerId });
      return;
    }
    if (req.method === 'POST' && path === '/commands') {
      let raw: string;
      try {
        raw = await readBody(req);
      } catch {
        sendJson(res, 413, { error: 'request body exceeds limit' });
        return;
      }
      if (envelopeExceedsLimit(raw)) {
        sendJson(res, 413, { error: 'request envelope exceeds limit' });
        return;
      }
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        sendJson(res, 400, { error: 'invalid JSON' });
        return;
      }
      const parsed = RunnerRequestSchema.safeParse(json);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'invalid runner request' });
        return;
      }
      const request = parsed.data;
      if (
        request.op !== 'submit' &&
        request.op !== 'abort' &&
        request.op !== 'shutdown' &&
        request.op !== 'grant' &&
        request.op !== 'deny' &&
        request.op !== 'clear_queue' &&
        request.op !== 'discover' &&
        request.op !== 'ssh_probe' &&
        request.op !== 'new_session' &&
        request.op !== 'archive_session' &&
        request.op !== 'fork_session' &&
        request.op !== 'list_models' &&
        request.op !== 'list_resources' &&
        request.op !== 'list_memory' &&
        request.op !== 'update_memory' &&
        request.op !== 'file_roots' &&
        request.op !== 'file_list' &&
        request.op !== 'file_read' &&
        request.op !== 'file_write' &&
        request.op !== 'file_read_bytes' &&
        request.op !== 'file_write_bytes' &&
        request.op !== 'file_create' &&
        request.op !== 'file_move' &&
        request.op !== 'file_remove' &&
        request.op !== 'terminal_open' &&
        request.op !== 'terminal_input' &&
        request.op !== 'terminal_close' &&
        request.op !== 'terminal_active' &&
        request.op !== 'terminal_output' &&
        request.op !== 'terminal_resize' &&
        request.op !== 'git_status' &&
        request.op !== 'git_diff' &&
        request.op !== 'git_branches' &&
        request.op !== 'git_checkout' &&
        request.op !== 'media_stage' &&
        request.op !== 'media_read' &&
        request.op !== 'session_history' &&
        request.op !== 'search_history' &&
        request.op !== 'set_enabled_models' &&
        request.op !== 'generate_title' &&
        request.op !== 'session_command'
      ) {
        sendJson(res, 501, { error: `operation '${request.op}' is not handled by the worker` });
        return;
      }
      // list_models is read-only allowlist metadata: it needs no
      // ownership lease, so the browser selector can render
      // before acquire. Every effect-bearing op still checks.
      if (
        request.op !== 'list_models' &&
        request.op !== 'list_resources' &&
        request.op !== 'list_memory' &&
        request.op !== 'session_history' &&
        request.op !== 'search_history' &&
        !leaseHeld(request.epoch)
      ) {
        sendJson(res, 403, { error: 'ownership lease not held' });
        return;
      }
      if (request.op === 'list_models') {
        journal.markDone(request.id, sha256Hex(raw));
        const catalog = loadProfileModelCatalog(config.piAgentDir, config.allowedEndpoints ?? []);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'list_models',
          // Authoritative profile catalog when present; the
          // legacy env list only as a no-profile fallback.
          ...(catalog.fromProfile
            ? {
                models: catalog.models,
                defaultProvider: catalog.defaultProvider,
                defaultModel: catalog.defaultModel,
                defaultThinkingLevel: catalog.defaultThinkingLevel,
                enabledModels: catalog.enabledModels,
                packages: catalog.packages,
              }
            : { models: config.modelAllowlist ?? [] }),
        });
        return;
      }
      if (request.op === 'list_resources') {
        journal.markDone(request.id, sha256Hex(raw));
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'list_resources',
          resources: discoverResources({ global: config.piAgentDir }),
        });
        return;
      }
      if (request.op === 'session_history') {
        if (!config.piSessionDir) {
          sendJson(res, 501, { error: 'session_history is not wired in this worker' });
          return;
        }
        const history = readSessionHistory(config.piSessionDir, request.sessionId, {
          ...(request.limit !== undefined ? { limit: request.limit } : {}),
          ...(request.before !== undefined ? { before: request.before } : {}),
          ...(request.leafId !== undefined ? { leafId: request.leafId } : {}),
        });
        if (!history) {
          sendJson(res, 404, { error: 'session not found' });
          return;
        }
        journal.markDone(request.id, sha256Hex(raw));
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'session_history',
          ...history,
        });
        return;
      }
      if (request.op === 'set_enabled_models') {
        // Worker-local settings write; no Pi process needed.
        // Empty patterns remove the key (all models enabled).
        try {
          const patterns = request.patterns
            .slice(0, 200)
            .map((p) => p.trim())
            .filter(Boolean);
          writeEnabledModels(config.piAgentDir, patterns);
          journal.markDone(request.id, sha256Hex(raw));
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: 'set_enabled_models',
            ok: true,
            patterns,
          });
        } catch (error) {
          sendJson(res, 502, {
            error: error instanceof Error ? error.message : 'settings write failed',
          });
        }
        return;
      }
      if (request.op === 'search_history') {
        if (!config.piSessionDir) {
          sendJson(res, 501, { error: 'search_history is not wired in this worker' });
          return;
        }
        const matches = searchSessionHistory(config.piSessionDir, request.query, {
          ...(request.maxMatches !== undefined ? { maxMatches: request.maxMatches } : {}),
        });
        journal.markDone(request.id, sha256Hex(raw));
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'search_history',
          matches,
        });
        return;
      }
      if (request.op === 'generate_title') {
        if (!config.piSessionDir || !request.sessionId) {
          sendJson(res, 400, { error: 'generate_title requires sessionId' });
          return;
        }
        try {
          const generated = await generateSessionTitle({
            agentDir: config.piAgentDir,
            sessionDir: config.piSessionDir,
            sessionId: request.sessionId,
            ...(request.modelId ? { model: request.modelId } : {}),
            allowedEndpoints: config.allowedEndpoints ?? [],
          });
          journal.markDone(request.id, sha256Hex(raw));
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: 'generate_title',
            title: generated.title,
            model: generated.model,
            provider: generated.provider,
          });
        } catch (error) {
          sendJson(res, 502, {
            error: error instanceof Error ? error.message : 'title generation failed',
          });
        }
        return;
      }
      if (request.op === 'session_command') {
        if (!pi.sessionCommand) {
          sendJson(res, 501, { error: 'session_command is not wired in this worker' });
          return;
        }
        let result: unknown;
        try {
          result = await pi.sessionCommand(request.sessionId, request.command);
        } catch (error) {
          sendJson(res, 502, {
            error: error instanceof Error ? error.message : 'session command failed',
          });
          return;
        }
        journal.markDone(request.id, sha256Hex(raw));
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'session_command',
          sessionId: request.sessionId,
          result: result ?? null,
        });
        return;
      }
      if (request.op === 'list_memory') {
        if (!config.memoryDir) {
          sendJson(res, 501, { error: 'memory store is not configured' });
          return;
        }
        journal.markDone(request.id, sha256Hex(raw));
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'list_memory',
          // Bounded: the bridge ack caps response bodies, so the
          // list carries excerpts; recall returns one full file.
          records: new MemoryService(config.memoryDir).list({ limit: 12, excerptChars: 1200 }),
        });
        return;
      }
      if (request.op === 'update_memory') {
        if (!config.memoryDir || !request.memoryId || !request.text) {
          sendJson(res, 400, { error: 'update_memory requires memoryId and text' });
          return;
        }
        const record = new MemoryService(config.memoryDir).update(request.memoryId, request.text);
        journal.markDone(request.id, sha256Hex(raw));
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'update_memory',
          record,
        });
        return;
      }
      // Browser file/terminal/media parity (06.1-06.3, wired
      // through the native engine in 09.1a4). All require the
      // ownership lease checked above; file mutations stay
      // approval-gated inside FileService, terminals are
      // operator-only and never model-callable.
      if (
        request.op === 'file_roots' ||
        request.op === 'file_list' ||
        request.op === 'file_read' ||
        request.op === 'file_write' ||
        request.op === 'file_read_bytes' ||
        request.op === 'file_write_bytes' ||
        request.op === 'file_create' ||
        request.op === 'file_move' ||
        request.op === 'file_remove'
      ) {
        if (!config.fileService) {
          sendJson(res, 501, { error: 'file service is not configured' });
          return;
        }
        try {
          let body: Record<string, unknown>;
          if (request.op === 'file_roots') body = { roots: config.fileService.rootHandles() };
          else if (request.op === 'file_list')
            body = { entries: config.fileService.list(request.handle) };
          else if (request.op === 'file_read')
            body = { ...config.fileService.read(request.handle) };
          else if (request.op === 'file_write') {
            config.fileService.write(request.handle, request.content);
            body = { ok: true };
          } else if (request.op === 'file_read_bytes') {
            const result = config.fileService.readBytes(request.handle);
            body = {
              handle: result.handle,
              data: result.bytes.toString('base64'),
              sizeBytes: result.sizeBytes,
            };
          } else if (request.op === 'file_write_bytes') {
            config.fileService.writeBytes(request.handle, Buffer.from(request.data, 'base64'), {
              overwrite: request.overwrite,
            });
            body = { ok: true };
          } else if (request.op === 'file_create') {
            const created = config.fileService.createIn(
              request.handle,
              request.name,
              Buffer.from(request.data, 'base64'),
              { overwrite: request.overwrite },
            );
            body = { ok: true, ...created };
          } else if (request.op === 'file_move') {
            config.fileService.move(request.handle, request.toHandle);
            body = { ok: true };
          } else {
            config.fileService.remove(request.handle);
            body = { ok: true };
          }
          journal.markDone(request.id, sha256Hex(raw));
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: request.op,
            ...body,
          });
        } catch {
          sendJson(res, 403, { error: 'file operation denied' });
        }
        return;
      }
      if (
        request.op === 'terminal_open' ||
        request.op === 'terminal_input' ||
        request.op === 'terminal_close' ||
        request.op === 'terminal_active' ||
        request.op === 'terminal_output' ||
        request.op === 'terminal_resize'
      ) {
        if (!config.terminalManager) {
          sendJson(res, 501, { error: 'terminal service is not configured' });
          return;
        }
        try {
          let body: Record<string, unknown>;
          if (request.op === 'terminal_open') {
            config.terminalManager.open(request.terminalId, request.cwd);
            body = { ok: true };
          } else if (request.op === 'terminal_input') {
            config.terminalManager.input(request.terminalId, request.data);
            body = { ok: true };
          } else if (request.op === 'terminal_close') {
            body = { closed: config.terminalManager.close(request.terminalId) };
          } else if (request.op === 'terminal_active') {
            body = { active: config.terminalManager.active() };
          } else if (request.op === 'terminal_resize') {
            config.terminalManager.resize(request.terminalId, request.cols, request.rows);
            body = { ok: true };
          } else {
            body = config.terminalManager.output(request.terminalId, request.after ?? 0);
          }
          journal.markDone(request.id, sha256Hex(raw));
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: request.op,
            ...body,
          });
        } catch {
          sendJson(res, 403, { error: 'terminal operation denied' });
        }
        return;
      }
      if (
        request.op === 'git_status' ||
        request.op === 'git_diff' ||
        request.op === 'git_branches' ||
        request.op === 'git_checkout'
      ) {
        if (!config.gitService) {
          sendJson(res, 501, { error: 'git service is not configured' });
          return;
        }
        try {
          let body: Record<string, unknown>;
          if (request.op === 'git_status') {
            body = { repo: request.repo, status: await config.gitService.status(request.repo) };
          } else if (request.op === 'git_diff') {
            body = { repo: request.repo, diff: await config.gitService.diff(request.repo) };
          } else if (request.op === 'git_branches') {
            body = { repo: request.repo, branches: await config.gitService.branches(request.repo) };
          } else {
            body = {
              repo: request.repo,
              result: await config.gitService.checkout(request.repo, request.branch),
            };
          }
          journal.markDone(request.id, sha256Hex(raw));
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: request.op,
            ...body,
          });
        } catch (error) {
          if (error instanceof GitServiceError) {
            // An approved non-repository is a normal result,
            // not a denial; other failures keep their class.
            if (error.code === 'git_not_a_repository' && request.op !== 'git_checkout') {
              const field =
                request.op === 'git_status'
                  ? 'status'
                  : request.op === 'git_diff'
                    ? 'diff'
                    : 'branches';
              journal.markDone(request.id, sha256Hex(raw));
              sendJson(res, 200, {
                protocolVersion: PROTOCOL_VERSION,
                kind: 'response',
                id: request.id,
                epoch: request.epoch,
                op: request.op,
                repo: request.repo,
                [field]: '',
                notARepository: true,
              });
              return;
            }
            if (error.code === 'git_not_found') sendJson(res, 404, { error: 'git path not found' });
            else if (error.code === 'git_denied')
              sendJson(res, 403, { error: 'git operation denied' });
            else sendJson(res, 502, { error: 'git operation failed' });
            return;
          }
          sendJson(res, 502, { error: 'git operation failed' });
        }
        return;
      }
      if (request.op === 'media_stage' || request.op === 'media_read') {
        if (!config.mediaStaging) {
          sendJson(res, 501, { error: 'media staging is not configured' });
          return;
        }
        try {
          let body: Record<string, unknown>;
          if (request.op === 'media_stage') {
            body = {
              ...config.mediaStaging.stage(
                request.taskId,
                Buffer.from(request.dataBase64, 'base64'),
              ),
            };
          } else {
            const staged = config.mediaStaging.read(request.taskId, request.mediaId);
            body = { mimeType: staged.mimeType, dataBase64: staged.data.toString('base64') };
          }
          journal.markDone(request.id, sha256Hex(raw));
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: request.op,
            ...body,
          });
        } catch {
          sendJson(res, 400, { error: 'media operation rejected' });
        }
        return;
      }
      if (request.op === 'submit') {
        const catalog = loadProfileModelCatalog(config.piAgentDir, config.allowedEndpoints ?? []);
        if (catalog.fromProfile && catalog.models.length > 0) {
          // Profile-authoritative: only models declared for an
          // allowed local endpoint may run. An explicit provider
          // is checked verbatim; a bare ID must match exactly
          // (IDs may contain `/`). The legacy env model list is
          // a fallback only, never an intersection here.
          if (request.modelId && !modelInCatalog(catalog, request.provider, request.modelId)) {
            sendJson(res, 403, { error: 'model is not in the local profile catalog' });
            return;
          }
        } else if (config.modelAllowlist) {
          if (config.modelAllowlist.length === 0) {
            sendJson(res, 403, { error: 'no models are allowlisted' });
            return;
          }
          if (request.modelId) {
            // Legacy encoding: 'provider/id' where id itself may
            // contain '/'; accept the full string or the suffix
            // after the first slash.
            const suffix = request.modelId.includes('/')
              ? request.modelId.slice(request.modelId.indexOf('/') + 1)
              : request.modelId;
            const candidates = [
              request.modelId,
              suffix,
              `${request.provider ?? ''}/${request.modelId}`,
            ];
            if (!candidates.some((c) => c && config.modelAllowlist!.includes(c))) {
              sendJson(res, 403, { error: 'model is not in the local allowlist' });
              return;
            }
          }
        }
      }
      // Durable dedup: identical retry returns the prior
      // acceptance without a second effect; a changed body
      // under the same id is a conflict, never an overwrite.
      const digest = sha256Hex(raw);
      const prior = journal.lookup(request.id);
      if (prior) {
        if (!journal.isDone(request.id)) {
          // Received but never confirmed: outcome uncertain.
          // Never replay, never ack as accepted.
          sendJson(res, 409, { error: 'command outcome is uncertain; not replayed' });
          return;
        }
        if (prior.digest === digest) {
          sendJson(res, 200, { accepted: true, duplicate: true, id: request.id });
        } else {
          sendJson(res, 409, { error: 'command id already used with a different body' });
        }
        return;
      }
      journal.recordBeforeEffect(request.id, request.op, digest);
      if (request.op === 'discover') {
        // Worker-side session discovery (04.9e7c): scan the
        // real session directory and report Pi header ids.
        const sessions = discoverSessions(config.piSessionDir);
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'discover',
          sessions,
          // Preserved archived files, so the control plane can
          // reconcile pre-fix archives without mistaking a
          // transient discovery gap for deletion.
          archivedIds: discoverArchivedSessionIds(config.piSessionDir),
        });
        return;
      }
      if (request.op === 'new_session') {
        if (!pi.newSession) {
          sendJson(res, 501, { error: 'new_session is not wired in this worker' });
          return;
        }
        let created: { sessionId: string };
        try {
          created = await pi.newSession(request.cwd);
        } catch {
          sendJson(res, 502, { error: 'pi rejected new session' });
          return;
        }
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'new_session',
          sessionId: created.sessionId,
        });
        return;
      }
      if (request.op === 'archive_session') {
        // Never rename the file Pi currently has loaded while
        // a turn could write to it. The control plane already
        // rejects sessions with a queued/running task, so when
        // idle, unload first by loading a fresh session, then
        // archive the now-unloaded file.
        if (pi.getActiveSessionId?.() === request.sessionId) {
          if (!pi.newSession) {
            sendJson(res, 409, { error: 'session is active' });
            return;
          }
          try {
            await pi.newSession();
          } catch {
            sendJson(res, 409, { error: 'session is active' });
            return;
          }
          if (pi.getActiveSessionId?.() === request.sessionId) {
            sendJson(res, 409, { error: 'session is active' });
            return;
          }
        }
        // Scoped archive (rename to a non-.jsonl name): the
        // file is preserved and restorable, discovery no
        // longer lists it, and Argus history rows remain.
        // Idempotent: a second archive of an already-archived
        // session succeeds with alreadyArchived instead of
        // reporting a missing file.
        const name = archiveSessionFile(config.piSessionDir, request.sessionId);
        if (name) {
          journal.markDone(request.id, digest);
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: 'archive_session',
            archived: true,
            name,
          });
          return;
        }
        if (hasArchivedSessionFile(config.piSessionDir, request.sessionId)) {
          journal.markDone(request.id, digest);
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: 'archive_session',
            archived: true,
            alreadyArchived: true,
          });
          return;
        }
        sendJson(res, 404, { error: 'session file not found' });
        return;
      }
      if (request.op === 'fork_session') {
        if (!config.piSessionDir) {
          sendJson(res, 501, { error: 'fork_session is not wired in this worker' });
          return;
        }
        try {
          const forked = forkSessionFileAt(
            config.piSessionDir,
            request.sessionId,
            request.entryId,
            request.includeEntry ?? false,
          );
          journal.markDone(request.id, digest);
          sendJson(res, 200, {
            protocolVersion: PROTOCOL_VERSION,
            kind: 'response',
            id: request.id,
            epoch: request.epoch,
            op: 'fork_session',
            sessionId: forked.sessionId,
            sessionPath: forked.sessionPath,
          });
        } catch {
          sendJson(res, 404, { error: 'source session not found' });
        }
        return;
      }
      if (request.op === 'ssh_probe') {
        if (!config.sshProbe) {
          sendJson(res, 501, { error: 'ssh probes are not wired in this worker' });
          return;
        }
        let result: { output: string };
        try {
          // This op is dispatched only after an approved
          // diagnostics request (dispatchApprovedSshProbe),
          // so the approval already covers this exact
          // alias/probe/command digest.
          result = await config.sshProbe({
            alias: request.alias,
            probe: request.probe,
            lines: request.lines,
            command: request.command,
            preApproved: true,
          });
        } catch (error) {
          sendJson(res, 502, {
            error:
              error instanceof Error && error.name === 'SshError'
                ? ((error as { code?: string }).code ?? 'probe_failed')
                : 'probe_failed',
          });
          return;
        }
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'ssh_probe',
          alias: request.alias,
          probe: request.probe,
          output: result.output,
        });
        return;
      }
      if (request.op === 'grant') {
        if (!config.grants) {
          sendJson(res, 501, { error: 'grants are not wired in this worker' });
          return;
        }
        config.grants.add({
          runId: request.runId,
          tool: request.tool,
          args: request.args,
          epoch: request.epoch,
          expiresAt: request.expiresAt,
        });
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'grant',
          runId: request.runId,
          granted: true,
        });
        return;
      }
      if (request.op === 'deny') {
        config.grants?.recordDenial?.({
          runId: request.runId,
          tool: request.tool,
          args: request.args,
          epoch: request.epoch,
          expiresAt: request.expiresAt,
        });
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'deny',
          runId: request.runId,
          denied: true,
        });
        return;
      }
      if (request.op === 'clear_queue') {
        pi.clearQueue?.(request.runId);
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'clear_queue',
          runId: request.runId,
          cleared: true,
        });
        return;
      }
      if (request.op === 'shutdown') {
        // Drain and close Pi before acknowledging: the control
        // plane only releases ownership after this response.
        if (!config.onShutdown) {
          sendJson(res, 501, { error: 'shutdown is not wired in this worker' });
          return;
        }
        try {
          await config.onShutdown();
        } catch {
          sendJson(res, 502, { error: 'worker shutdown failed' });
          return;
        }
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'shutdown',
          stopped: true,
        });
        return;
      }
      if (request.op === 'submit') {
        if (!request.prompt && !request.images?.length) {
          sendJson(res, 400, { error: 'submit requires a prompt or images' });
          return;
        }
        const runId = `run-${request.id}`;
        let outcome;
        try {
          outcome = await pi.submitTurn({
            runId,
            sessionId: request.sessionId,
            prompt: request.prompt,
            modelId: request.modelId,
            ...(request.provider ? { provider: request.provider } : {}),
            thinkingLevel: request.thinkingLevel,
            ...(request.images?.length ? { images: request.images } : {}),
            epoch: request.epoch,
          });
        } catch {
          // Pi rejected the turn: leave the journal entry
          // received-only (uncertain), never mark done.
          sendJson(res, 502, { error: 'pi rejected the turn' });
          return;
        }
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'submit',
          runId,
          sessionId: outcome.sessionId ?? request.sessionId ?? 'pending',
          disposition: outcome.disposition,
        });
      } else {
        pi.abort(request.runId);
        journal.markDone(request.id, digest);
        sendJson(res, 200, {
          protocolVersion: PROTOCOL_VERSION,
          kind: 'response',
          id: request.id,
          epoch: request.epoch,
          op: 'abort',
          runId: request.runId,
          aborted: true,
        });
      }
      return;
    }
    if (req.method === 'POST' && path === '/artifacts/chunk') {
      let body: {
        transferId?: string;
        runId?: string;
        epoch?: number;
        commandId?: string;
        dataBase64?: string;
      };
      try {
        body = JSON.parse(await readBody(req)) as typeof body;
      } catch {
        sendJson(res, 400, { error: 'invalid JSON' });
        return;
      }
      if (
        !body.transferId ||
        !body.runId ||
        body.epoch === undefined ||
        !body.commandId ||
        !body.dataBase64
      ) {
        sendJson(res, 400, { error: 'artifact chunk fields are required' });
        return;
      }
      try {
        artifacts.writeChunk(
          {
            transferId: body.transferId,
            runId: body.runId,
            epoch: body.epoch,
            commandId: body.commandId,
          },
          Buffer.from(body.dataBase64, 'base64'),
        );
        sendJson(res, 200, { ok: true });
      } catch (error) {
        sendJson(res, 409, { error: error instanceof Error ? error.message : 'artifact rejected' });
      }
      return;
    }
    if (req.method === 'GET' && path === '/events') {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const runId = url.searchParams.get('runId');
      if (!runId) {
        sendJson(res, 400, { error: 'runId is required' });
        return;
      }
      const afterCursorParam = url.searchParams.get('afterCursor');
      const stored = spool.get(runId) ?? [];
      if (afterCursorParam === null) {
        // Legacy drain: take everything and clear the spool.
        spool.set(runId, []);
        sendJson(res, 200, { runId, events: stored.slice(0, LIMITS.maxEventBatch) });
      } else {
        // Cursor replay: return only newer events and keep the
        // spool so a lost ack can be retried without re-execution.
        const afterCursor = Number(afterCursorParam);
        if (!Number.isInteger(afterCursor) || afterCursor < 0) {
          sendJson(res, 400, { error: 'afterCursor must be a non-negative integer' });
          return;
        }
        const events = stored
          .filter((event) => event.cursor > afterCursor)
          .slice(0, LIMITS.maxEventBatch);
        sendJson(res, 200, { runId, events, nextCursor: events.at(-1)?.cursor ?? afterCursor });
      }
      return;
    }
    sendJson(res, 404, { error: 'no route' });
  };

  if (config.certFile && config.keyFile) {
    return createHttpsServer(
      {
        key: readFileSync(config.keyFile),
        cert: readFileSync(config.certFile),
        requestCert: true,
        rejectUnauthorized: false,
      },
      (req, res) => {
        void handler(req, res);
      },
    );
  }
  return createServer((req, res) => {
    void handler(req, res);
  });
}

/** Scan every nested Pi session file: header id + message count
 *  per .jsonl file, sorted by id (04.9e7c, recursive in 09.1a1). */
export function discoverSessions(
  sessionDir: string,
): { id: string; title: string; status: 'idle'; messageCount: number }[] {
  return discoverSessionRows(sessionDir);
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
