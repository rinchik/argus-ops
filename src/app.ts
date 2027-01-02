import type { FastifyInstance } from 'fastify';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, MEDIA_DIR, type AppConfig, type ConfigOverrides } from './config/index.js';
import { scanProfileSkills } from './providers/native-profile.js';
import { createLogger, type Logger } from './logging/logger.js';
import { MetricsRegistry } from './metrics/registry.js';
import { openDatabase } from './db/connection.js';
import { runMigrations } from './db/migrations.js';
import { Store } from './db/store.js';
import { SessionManager } from './sessions/manager.js';
import { PiClient } from './pi/client.js';
import { NativeEngine } from './pi/native-engine.js';
import type { PiEngine } from './pi/engine.js';
import { FileFence } from './sessions/fence.js';
import { ProfileOwnership } from './sessions/profile-ownership.js';
import { NativeDispatch } from './ingest/native-dispatch.js';
import { TaskManager } from './tasks/manager.js';
import { DEFAULT_CONTEXT_MAX_BYTES, DEFAULT_CONTEXT_MESSAGES } from './tasks/context.js';
import { IngestService, type TaskOperations } from './ingest/service.js';
import { NotifierRegistry } from './core/notifier-registry.js';
import { createApiServer, type ServiceStatus } from './api/server.js';
import { createCaddyListener } from './api/caddy.js';
import { createBridgeListener } from './bridge/listener.js';
import { enrollBridgeIdentitiesFromFile } from './bridge/enrollment.js';
import { collectResourceInventory } from './pi/resources.js';
import { MediaStore } from './media/store.js';
import { probeOllama, resolveOllamaBaseUrl } from './pi/ollama.js';
import type { Notifier } from './core/types.js';
import { ConfigError } from './core/errors.js';

/**
 * Application composition root.
 *
 * Wires config -> storage -> engine -> channel adapter -> API, and owns the
 * graceful shutdown sequence. Everything else stays independently testable.
 */

export interface App {
  readonly config: AppConfig;
  readonly logger: Logger;
  readonly metrics: MetricsRegistry;
  readonly store: Store;
  readonly pi: PiEngine;
  readonly manager: TaskManager;
  readonly nativeEngine: NativeEngine | null;
  readonly api: FastifyInstance;
  start(): Promise<void>;
  stop(): Promise<void>;
}

/** Locate the built dashboard (production: <dist>/web; dev: ./web/dist). */
function resolveWebRoot(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, 'web'),
    join(process.cwd(), 'web', 'dist'),
    join(process.cwd(), 'dist', 'web'),
  ];
  return candidates.find((candidate) => existsSync(join(candidate, 'index.html')));
}

/** Notifier that drops everything (no channel adapters configured). */
const noopNotifier: Notifier = {
  sendAck: () => Promise.resolve(),
  sendProgress: () => Promise.resolve(),
  sendResult: () => Promise.resolve(),
  sendError: () => Promise.resolve(),
};

export async function createApp(
  env: NodeJS.ProcessEnv = process.env,
  overrides: ConfigOverrides = {},
): Promise<App> {
  const config = loadConfig(env, overrides);
  if (config.native.enabled && !config.bridge.enabled) {
    throw new ConfigError('native mode requires the bridge listener');
  }
  const logger = createLogger({
    level: config.logging.level,
    service: 'argus-ops',
  });
  const metrics = new MetricsRegistry();
  const startedAtMs = Date.now();
  // Audit the effective tool boundary at startup: bash presence is a
  // security-relevant decision (ADR-0021), never silent.
  logger.info(
    { tools: config.pi.tools, commandExecution: config.pi.tools.includes('bash') },
    'pi tool allowlist',
  );

  const { db, fts5 } = openDatabase(config.db.path);
  const migrationResult = runMigrations(db, fts5);
  logger.info(
    { migrations: migrationResult.applied, latest: migrationResult.latestVersion, fts5 },
    'database ready',
  );
  const store = new Store(db, fts5);

  const sessions = new SessionManager(config.session.idleTtlMs);
  // The Pi child process spawns with cwd=workdir; make sure it exists.
  mkdirSync(config.pi.workdir, { recursive: true });
  mkdirSync(config.pi.agentDir, { recursive: true });
  const fence = new FileFence(config.native.fenceDir);
  const ownership = new ProfileOwnership(
    store,
    fence,
    join(config.native.fenceDir, 'journal.json'),
  );
  // Native mode: execution goes through the bridge/relay/worker
  // pipeline. The legacy in-process PiClient and Discord are
  // disabled; history, metrics, and the API remain readable.
  const nativeEngine = config.native.enabled
    ? new NativeEngine({
        store,
        synthetic: false,
        runnerConnected: () => {
          const hb = store.lastBridgeHeartbeat();
          return (
            config.bridge.enabled && hb !== null && Date.now() - Date.parse(hb.lastSeenAt) <= 10_000
          );
        },
        canDispatch: () => ownership.canDispatch(),
      })
    : null;
  const pi: PiEngine =
    nativeEngine ?? new PiClient({ config: config.pi, logger: logger.child({ component: 'pi' }) });

  // Channel adapters register themselves per conversation in the
  // registry; the engine notifies by conversation key (Phase 6).
  const notifierRegistry = new NotifierRegistry(noopNotifier);

  const manager = new TaskManager({
    store,
    pi,
    sessions,
    notifier: notifierRegistry,
    metrics,
    logger: logger.child({ component: 'tasks' }),
    concurrency: config.tasks.concurrency,
    piTimeoutMs: config.pi.timeoutMs,
    redactSecrets: config.logging.redactSecrets,
    progressEnabled: config.progress.enabled,
    native: !!nativeEngine,
    contextMessages: DEFAULT_CONTEXT_MESSAGES,
    contextMaxBytes: DEFAULT_CONTEXT_MAX_BYTES,
    mediaStore: new MediaStore(MEDIA_DIR),
    workdir: config.pi.workdir,
  });

  // Shared task operations and ingest — one pipeline, used by
  // the API write endpoints and native dispatch.
  const taskOps: TaskOperations = {
    submit: (input) => manager.submit(input),
    continueTask: (input, taskId) => manager.continueTask(input, taskId),
    cancel: (taskId, notifyKey) => manager.cancel(taskId, notifyKey),
    getTask: (taskId) => store.getTask(taskId),
    getConversation: (id) => {
      const row = store.getConversation(id);
      return row ? { id: row.id, source: row.source } : null;
    },
    listTasksForConversation: (conversationId, limit) => store.listTasks({ conversationId, limit }),
    createConversation: (input) => store.createConversation(input),
    findConversation: (source, channelId) => store.findConversation(source, channelId),
    recordMessage: (input) =>
      store.appendMessage({
        conversationId: input.conversationId,
        taskId: input.taskId,
        role: input.role,
        content: input.content,
        direction: input.direction,
        kind: input.kind,
        senderId: input.senderId,
        senderDisplayName: input.senderDisplayName,
        externalMessageId: input.externalMessageId,
        sentAt: input.sentAt,
      }),
  };
  const ingest = new IngestService(taskOps, logger.child({ component: 'ingest' }));

  const api = await createApiServer({
    store,
    metrics,
    logger: logger.child({ component: 'api' }),
    token: config.api.token,
    allowedHosts: config.api.allowedHosts,
    ...(config.auth.mode === 'v2' && config.auth.sessionSecret
      ? {
          auth: {
            sessionSecret: config.auth.sessionSecret,
            idleTtlMs: config.auth.idleTtlMs,
            absoluteTtlMs: config.auth.absoluteTtlMs,
          },
        }
      : {}),
    ingest,
    taskOps,
    allowedModels: config.pi.allowedModels,
    allowedEndpoints: config.pi.allowedEndpoints,
    nativeSessionDir: config.native.sessionDir,
    ...(nativeEngine
      ? {
          nativeEngine,
          sshDiagnostics: {
            enabled: true,
            currentEpoch: () => store.getProfileOwnership().epoch,
          },
          sshDispatchGuard: () => ownership.canDispatch() && !nativeEngine.isRunning(),
          skills: scanProfileSkills(config.pi.agentDir),
          memoryProvider: () => ({
            list: () => nativeEngine.listMemory(),
            search: async (query: string) =>
              (await nativeEngine.listMemory()).filter((r) =>
                r.text.toLowerCase().includes(query.toLowerCase()),
              ),
            recall: async (id: string) =>
              (await nativeEngine.listMemory()).find((r) => r.id === id) ?? null,
            update: (id: string, text: string) => nativeEngine.updateMemory(id, text),
          }),
          fileProvider: () => ({
            rootHandles: () => nativeEngine.fileRoots(),
            list: (handle: string) => nativeEngine.fileList(handle),
            read: (handle: string) => nativeEngine.fileRead(handle),
            write: (handle: string, content: string) => nativeEngine.fileWrite(handle, content),
            readBytes: (handle: string) => nativeEngine.fileReadBytes(handle),
            writeBytes: (handle: string, bytes: Buffer, opts?: { overwrite?: boolean }) =>
              nativeEngine.fileWriteBytes(handle, bytes, opts),
            create: (
              parentHandle: string,
              name: string,
              bytes: Buffer,
              opts?: { overwrite?: boolean },
            ) => nativeEngine.fileCreate(parentHandle, name, bytes, opts),
            move: (fromHandle: string, toHandle: string) =>
              nativeEngine.fileMove(fromHandle, toHandle),
            remove: (handle: string) => nativeEngine.fileRemove(handle),
          }),
          terminalProvider: () => ({
            open: (id: string, cwd: string) => nativeEngine.terminalOpen(id, cwd),
            input: (id: string, data: string) => nativeEngine.terminalInput(id, data),
            resize: (id: string, cols: number, rows: number) =>
              nativeEngine.terminalResize(id, cols, rows),
            close: (id: string) => nativeEngine.terminalClose(id),
            active: () => nativeEngine.terminalActive(),
            output: (id: string, after = 0) => nativeEngine.terminalOutput(id, after),
          }),
          mediaProvider: () => ({
            stage: (taskId: string, data: Buffer) => nativeEngine.mediaStage(taskId, data),
            read: (taskId: string, id: string) => nativeEngine.mediaRead(taskId, id),
          }),
          gitProvider: () => ({
            status: (repo: string) => nativeEngine.gitStatus(repo),
            diff: (repo: string) => nativeEngine.gitDiff(repo),
            branches: (repo: string) => nativeEngine.gitBranches(repo),
            checkout: (repo: string, branch: string) => nativeEngine.gitCheckout(repo, branch),
            addWorktree: () =>
              Promise.reject(new Error('worktrees are not wired in this deployment')),
            removeWorktree: () =>
              Promise.reject(new Error('worktrees are not wired in this deployment')),
          }),
        }
      : {}),
    nativeDispatch: nativeEngine
      ? new NativeDispatch(store, taskOps, {
          runnerConnected: () => {
            const hb = store.lastBridgeHeartbeat();
            return (
              config.bridge.enabled &&
              hb !== null &&
              Date.now() - Date.parse(hb.lastSeenAt) <= 10_000
            );
          },
          canDispatch: () => ownership.canDispatch(),
        })
      : undefined,
    runnerStatus: nativeEngine
      ? () => {
          const hb = store.lastBridgeHeartbeat();
          return {
            connected:
              config.bridge.enabled &&
              hb !== null &&
              Date.now() - Date.parse(hb.lastSeenAt) <= 10_000,
            synthetic: false,
          };
        }
      : undefined,
    profileOwnership: {
      fence,
      liveEnabled: config.native.enabled,
      journalFile: join(config.native.fenceDir, 'journal.json'),
    },
    mediaStore: new MediaStore(MEDIA_DIR),
    webRoot: resolveWebRoot(),
    startedAtMs,
    piInfo: {
      provider: config.pi.provider ?? null,
      model: config.pi.model ?? null,
      tools: config.pi.tools,
    },
    // Ollama URL is derived from the isolated agent dir's models.json.
    ollama: () => probeOllama(resolveOllamaBaseUrl(config.pi.agentDir)),
    resources: async () => {
      // Live RPC diagnostics are best-effort: filesystem inventory is the
      // authoritative read-only source; a stopped Pi must not break it.
      let live = null;
      if (nativeEngine) {
        // Native mode: live RPC diagnostics live in the worker;
        // the filesystem inventory remains authoritative here.
        live = {
          available: false,
          error: 'native mode: live RPC diagnostics are in the worker',
          commands: [],
          models: [],
          state: null,
        };
      } else if (pi.isRunning()) {
        const legacyPi = pi as PiClient;
        const [commands, models, state] = await Promise.allSettled([
          legacyPi.getCommands(),
          legacyPi.getAvailableModels(),
          legacyPi.getState(),
        ]);
        if (commands.status === 'fulfilled' || models.status === 'fulfilled') {
          live = {
            available: true,
            error: null,
            commands:
              commands.status === 'fulfilled' && commands.value ? [...commands.value.commands] : [],
            models: models.status === 'fulfilled' && models.value ? [...models.value.models] : [],
            state: state.status === 'fulfilled' ? state.value : null,
          };
        } else {
          live = {
            available: false,
            error: 'pi RPC diagnostics unavailable',
            commands: [],
            models: [],
            state: null,
          };
        }
      } else {
        live = {
          available: false,
          error: 'pi process is not running',
          commands: [],
          models: [],
          state: null,
        };
      }
      return collectResourceInventory({
        agentDir: config.pi.agentDir,
        tools: config.pi.tools,
        provider: config.pi.provider,
        model: config.pi.model,
        noExtensions: config.pi.noExtensions,
        noSkills: config.pi.noSkills,
        noPromptTemplates: config.pi.noPromptTemplates,
        extraSkillDirs: config.pi.extraSkillDirs,
        extraExtensionDirs: config.pi.extraExtensionDirs,
        extraPromptDirs: config.pi.extraPromptDirs,
        extraPackageDirs: config.pi.extraPackageDirs,
        extensions: config.pi.extensions,
        skills: config.pi.skills,
        promptTemplates: config.pi.promptTemplates,
        live,
      });
    },
    serviceStatus: (): ServiceStatus => ({
      database: store.ping() ? 'ok' : 'error',
      pi: nativeEngine
        ? config.bridge.enabled
          ? 'running'
          : 'stopped'
        : pi.isRunning()
          ? 'running'
          : 'stopped',
    }),
  });

  const caddy =
    config.native.enabled && env['ARGUS_CADDY_MTLS'] === 'true'
      ? createCaddyListener(api, '/run/certs/caddy')
      : null;
  const bridge =
    config.bridge.enabled && config.bridge.certFile && config.bridge.keyFile
      ? createBridgeListener(
          store,
          {
            enabled: true,
            port: config.bridge.port,
            certFile: config.bridge.certFile,
            keyFile: config.bridge.keyFile,
            caFile: config.bridge.caFile,
          },
          logger.child({ component: 'bridge' }),
        )
      : null;

  return {
    config,
    logger,
    metrics,
    store,
    pi,
    manager,
    nativeEngine,
    api,
    async start(): Promise<void> {
      if (config.bridge.enabled && config.bridge.identitiesFile) {
        enrollBridgeIdentitiesFromFile(store, config.bridge.identitiesFile);
      }
      if (!nativeEngine) {
        await (pi as PiClient).start();
      }
      manager.start();
      await api.listen({ host: config.api.host, port: config.api.port });
      logger.info({ host: config.api.host, port: config.api.port }, 'api listening');
      if (caddy) {
        await new Promise<void>((resolve, reject) => {
          caddy.once('error', reject);
          caddy.listen(8443, '0.0.0.0', resolve);
        });
      }
      if (bridge) {
        await new Promise<void>((resolve, reject) => {
          bridge.once('error', reject);
          bridge.listen(config.bridge.port, '0.0.0.0', () => {
            logger.info({ port: config.bridge.port }, 'bridge listening (internal only)');
            resolve();
          });
        });
      }
    },
    async stop(): Promise<void> {
      logger.info({}, 'shutdown initiated');
      const steps: [string, () => Promise<void>][] = [['api', () => api.close()]];
      if (caddy) {
        steps.unshift([
          'caddy',
          () =>
            new Promise<void>((resolve) => {
              caddy.close(() => resolve());
              caddy.closeAllConnections();
            }),
        ]);
      }
      if (bridge) {
        steps.push(['bridge', () => new Promise<void>((resolve) => bridge.close(() => resolve()))]);
      }
      steps.push(['tasks', () => manager.stop()]);
      if (!nativeEngine) {
        steps.push(['pi', () => (pi as PiClient).stop()]);
      }
      for (const [name, step] of steps) {
        try {
          await step();
        } catch (err) {
          logger.warn(
            { err: err instanceof Error ? err.message : String(err), step: name },
            'shutdown step failed',
          );
        }
      }
      store.close();
      logger.info({}, 'shutdown complete');
    },
  };
}
