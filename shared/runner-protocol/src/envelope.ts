import { z } from 'zod';
import { LIMITS, PROTOCOL_VERSION } from './limits.js';

/**
 * Versioned runner protocol envelopes (task 03.1).
 *
 * Three discriminated families:
 * - requests: operations the control plane sends to a worker
 * - responses: standalone replies, one schema per operation
 *   (never nested inside a generic success wrapper)
 * - events: streaming run updates with monotonic cursors
 *
 * Pure schema definitions only: no fs, exec, or network imports.
 * Handlers are not enabled by this package (see 03.3+).
 */

export const idSchema = z.string().min(1).max(LIMITS.maxIdChars);
export const digestSchema = z
  .string()
  .regex(/^sha256:[0-9a-f]{64}$/, 'digest must be sha256:<64 lowercase hex>');
const cursorSchema = z.number().int().nonnegative();
const epochSchema = z.number().int().nonnegative();

const baseRequest = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  kind: z.literal('request'),
  id: idSchema,
  epoch: epochSchema,
};

export const RegisterRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('register'),
  workerId: idSchema,
  version: z.string().min(1).max(LIMITS.maxIdChars),
  capabilities: z.array(z.string().min(1).max(LIMITS.maxIdChars)).max(100),
});

export const DiscoverRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('discover'),
  projectId: idSchema.optional(),
});

export const SubmitRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('submit'),
  // Omitted means start a fresh session. A supplied id must
  // resolve to an existing session file in the worker
  // (09.1a4); the worker rejects missing ids instead of
  // silently starting a new session.
  sessionId: idSchema.optional(),
  // Empty is valid when the turn carries images: Pi accepts
  // an image-only prompt. The worker rejects a turn with
  // neither text nor images.
  prompt: z.string().max(LIMITS.maxPromptChars),
  modelId: idSchema.optional(),
  /** Explicit provider for modelId (ids may contain `/`). */
  provider: z.string().min(1).max(256).optional(),
  thinkingLevel: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
  images: z
    .array(
      z.object({
        type: z.literal('image'),
        data: z.string().min(1).max(1_000_000),
        mimeType: z.string().min(1).max(64),
      }),
    )
    .max(4)
    .optional(),
});

export const AbortRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('abort'),
  runId: idSchema,
});

export const EventsRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('events'),
  runId: idSchema,
  afterCursor: cursorSchema,
});

export const ShutdownRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('shutdown'),
});

export const GrantRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('grant'),
  runId: idSchema,
  tool: idSchema,
  args: z.unknown(),
  expiresAt: z.number().int().positive(),
});

export const DenyRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('deny'),
  runId: idSchema,
  tool: idSchema,
  args: z.unknown(),
  expiresAt: z.number().int().positive(),
});

export const ClearQueueRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('clear_queue'),
  runId: idSchema,
});

export const SshProbeRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('ssh_probe'),
  alias: idSchema,
  probe: z.enum(['health', 'log-tail', 'command']),
  lines: z.number().int().min(1).max(200).optional(),
  // Exact operator-declared remote command (09.1a3). The worker
  // rejects it unless it byte-matches a target's approvedCommands.
  command: z.string().min(1).max(500).optional(),
});

export const NewSessionRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('new_session'),
  cwd: z.string().min(1).max(1024).optional(),
});

export const ArchiveSessionRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('archive_session'),
  sessionId: idSchema,
});
export const ForkSessionRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('fork_session'),
  sessionId: z.string().min(1).max(256),
  /** Branch point: copy the ancestor path up to (and, when
   *  includeEntry is set, including) this entry id. */
  entryId: z.string().min(1).max(256).optional(),
  includeEntry: z.boolean().optional(),
});

export const ListModelsRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('list_models'),
});

export const ListResourcesRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('list_resources'),
});

export const ListMemoryRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('list_memory'),
});

export const UpdateMemoryRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('update_memory'),
  memoryId: z.string().min(1).max(200),
  text: z.string().min(1).max(4000),
});

export const FileRootsRequestSchema = z.object({ ...baseRequest, op: z.literal('file_roots') });
export const FileListRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_list'),
  handle: z.string().min(1).max(512),
});
export const FileReadRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_read'),
  handle: z.string().min(1).max(512),
});
export const FileWriteRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_write'),
  handle: z.string().min(1).max(512),
  content: z.string().max(1_000_000),
});
export const FileReadBytesRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_read_bytes'),
  handle: z.string().min(1).max(512),
});
export const FileWriteBytesRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_write_bytes'),
  handle: z.string().min(1).max(512),
  data: z.string().max(1_400_000),
  overwrite: z.boolean().optional(),
});
export const FileCreateRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_create'),
  handle: z.string().min(1).max(512),
  name: z.string().min(1).max(256),
  data: z.string().max(1_400_000),
  overwrite: z.boolean().optional(),
});
export const FileMoveRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_move'),
  handle: z.string().min(1).max(512),
  toHandle: z.string().min(1).max(512),
});
export const FileRemoveRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('file_remove'),
  handle: z.string().min(1).max(512),
});
export const TerminalOpenRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('terminal_open'),
  terminalId: idSchema,
  cwd: z.string().min(1).max(500),
});
export const TerminalInputRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('terminal_input'),
  terminalId: idSchema,
  data: z.string().max(10_000),
});
export const TerminalCloseRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('terminal_close'),
  terminalId: idSchema,
});
export const TerminalActiveRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('terminal_active'),
});
export const TerminalOutputRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('terminal_output'),
  terminalId: idSchema,
  after: z.number().int().nonnegative().optional(),
});
export const TerminalResizeRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('terminal_resize'),
  terminalId: idSchema,
  cols: z.number().int().min(10).max(500),
  rows: z.number().int().min(3).max(200),
});
export const MediaStageRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('media_stage'),
  taskId: idSchema,
  dataBase64: z.string().min(1).max(4_000_000),
});
export const MediaReadRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('media_read'),
  taskId: idSchema,
  mediaId: idSchema,
});

export const SessionHistoryRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('session_history'),
  sessionId: z.string().min(1).max(256),
  limit: z.number().int().min(1).max(200).optional(),
  before: z.string().min(1).max(256).optional(),
  leafId: z.string().min(1).max(256).optional(),
});

/** Named, validated Pi session command forwarded to the worker.
 *  The worker maps it onto Pi RPC; unknown types are rejected
 *  there, never simulated. */
export const SessionCommandRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('session_command'),
  sessionId: z.string().min(1).max(256),
  command: z.record(z.string(), z.unknown()),
});

export const GitStatusRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('git_status'),
  repo: z.string().min(1).max(1024),
});
export const GitDiffRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('git_diff'),
  repo: z.string().min(1).max(1024),
});
export const GitBranchesRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('git_branches'),
  repo: z.string().min(1).max(1024),
});
export const GitCheckoutRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('git_checkout'),
  repo: z.string().min(1).max(1024),
  branch: z.string().min(1).max(256),
});

export const SetEnabledModelsRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('set_enabled_models'),
  patterns: z.array(z.string().min(1).max(256)).max(200),
});
export const SearchHistoryRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('search_history'),
  query: z.string().min(2).max(200),
  maxMatches: z.number().int().min(1).max(50).optional(),
});
export const GenerateTitleRequestSchema = z.object({
  ...baseRequest,
  op: z.literal('generate_title'),
  sessionId: z.string().min(1).max(256),
  // Omitted: the worker selects the most efficient available
  // local model automatically.
  modelId: idSchema.optional(),
});

export const RunnerRequestSchema = z.discriminatedUnion('op', [
  RegisterRequestSchema,
  DiscoverRequestSchema,
  SubmitRequestSchema,
  AbortRequestSchema,
  EventsRequestSchema,
  ShutdownRequestSchema,
  GrantRequestSchema,
  DenyRequestSchema,
  ClearQueueRequestSchema,
  SshProbeRequestSchema,
  NewSessionRequestSchema,
  ArchiveSessionRequestSchema,
  ForkSessionRequestSchema,
  ListModelsRequestSchema,
  ListResourcesRequestSchema,
  ListMemoryRequestSchema,
  UpdateMemoryRequestSchema,
  FileRootsRequestSchema,
  FileListRequestSchema,
  FileReadRequestSchema,
  FileWriteRequestSchema,
  FileReadBytesRequestSchema,
  FileWriteBytesRequestSchema,
  FileCreateRequestSchema,
  FileMoveRequestSchema,
  FileRemoveRequestSchema,
  TerminalOpenRequestSchema,
  TerminalInputRequestSchema,
  TerminalCloseRequestSchema,
  TerminalActiveRequestSchema,
  TerminalOutputRequestSchema,
  TerminalResizeRequestSchema,
  MediaStageRequestSchema,
  MediaReadRequestSchema,
  SessionHistoryRequestSchema,
  SetEnabledModelsRequestSchema,
  SearchHistoryRequestSchema,
  GenerateTitleRequestSchema,
  SessionCommandRequestSchema,
  GitStatusRequestSchema,
  GitDiffRequestSchema,
  GitBranchesRequestSchema,
  GitCheckoutRequestSchema,
]);

export type RunnerRequest = z.infer<typeof RunnerRequestSchema>;

/* Standalone responses: one schema per operation. */

const baseResponse = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  kind: z.literal('response'),
  id: idSchema,
  epoch: epochSchema,
};

const HistoryEntrySchema = z.object({
  id: z.string().min(1).max(256),
  parentId: z.string().max(256).nullable(),
  type: z.string().min(1).max(64),
  timestamp: z.string().max(64).optional(),
  role: z.enum(['user', 'assistant', 'system', 'tool']).optional(),
  content: z
    .array(z.object({ type: z.string().max(64) }).passthrough())
    .max(50)
    .optional(),
  name: z.string().max(256).optional(),
  provider: z.string().max(256).optional(),
  modelId: z.string().max(512).optional(),
  level: z.string().max(32).optional(),
  usage: z.record(z.string(), z.number()).optional(),
  details: z.string().max(4000).optional(),
});

export const SetEnabledModelsResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('set_enabled_models'),
  ok: z.boolean(),
  patterns: z.array(z.string().max(256)).max(200),
});
export const SearchHistoryResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('search_history'),
  matches: z
    .array(
      z.object({
        sessionId: idSchema,
        entryId: z.string().min(1).max(256),
        role: z.enum(['user', 'assistant']),
        snippet: z.string().max(200),
        timestamp: z.string().max(64).optional(),
      }),
    )
    .max(50),
});
export const GenerateTitleResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('generate_title'),
  title: z.string().min(1).max(80),
  model: z.string().min(1).max(512).optional(),
  provider: z.string().min(1).max(256).optional(),
});

export const SessionHistoryResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('session_history'),
  sessionId: idSchema,
  cwd: z.string().max(1024).optional(),
  leafId: z.string().max(256).nullable(),
  entries: z.array(HistoryEntrySchema).max(200),
  hasMore: z.boolean(),
});

export const SessionCommandResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('session_command'),
  sessionId: idSchema,
  result: z.unknown(),
});

export const GitStatusResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('git_status'),
  repo: z.string().max(1024),
  status: z.string().max(64_000),
});
export const GitDiffResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('git_diff'),
  repo: z.string().max(1024),
  diff: z.string().max(64_000),
});
export const GitBranchesResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('git_branches'),
  repo: z.string().max(1024),
  branches: z.string().max(16_000),
});
export const GitCheckoutResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('git_checkout'),
  repo: z.string().max(1024),
  result: z.string().max(16_000),
});

export const RegisterResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('register'),
  accepted: z.boolean(),
  workerId: idSchema,
});

export const DiscoveredSessionSchema = z.object({
  id: idSchema,
  title: z.string().max(256),
  status: z.enum(['idle', 'running', 'error']),
  messageCount: z.number().int().nonnegative(),
  cwd: z.string().max(1024).optional(),
  updatedAt: z.string().max(64).optional(),
  digest: digestSchema.optional(),
});

export const DiscoverResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('discover'),
  sessions: z.array(DiscoveredSessionSchema).max(LIMITS.maxDiscoverEntries),
});

export const SubmitResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('submit'),
  runId: idSchema,
  sessionId: idSchema,
});

export const AbortResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('abort'),
  runId: idSchema,
  aborted: z.boolean(),
});

export const EventsResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('events'),
  runId: idSchema,
  events: z.array(z.lazy(() => RunEventSchema)).max(LIMITS.maxEventBatch),
  nextCursor: cursorSchema,
});

export const ShutdownResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('shutdown'),
  stopped: z.boolean(),
});

export const GrantResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('grant'),
  runId: idSchema,
  granted: z.boolean(),
});

export const DenyResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('deny'),
  runId: idSchema,
  denied: z.boolean(),
});

export const ClearQueueResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('clear_queue'),
  runId: idSchema,
  cleared: z.boolean(),
});

export const SshProbeResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('ssh_probe'),
  alias: idSchema,
  probe: z.enum(['health', 'log-tail', 'command']),
  output: z.string().max(64 * 1024),
});

export const NewSessionResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('new_session'),
  sessionId: idSchema,
});

export const ArchiveSessionResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('archive_session'),
  archived: z.boolean(),
  name: z.string().max(512).optional(),
});
export const ForkSessionResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('fork_session'),
  sessionId: idSchema,
  sessionPath: z.string().min(1),
});

export const ListModelsResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('list_models'),
  // Legacy ids, or the authoritative profile catalog (P.1).
  models: z
    .array(
      z.union([
        idSchema,
        z.object({
          id: idSchema,
          provider: z.string().min(1).max(256),
          name: z.string().max(256).optional(),
          baseUrl: z.string().max(1024).optional(),
          api: z.string().max(64).optional(),
          reasoning: z.boolean().optional(),
          contextWindow: z.number().int().positive().optional(),
          maxTokens: z.number().int().positive().optional(),
          input: z.array(z.string().max(32)).max(8).optional(),
          available: z.boolean().optional(),
        }),
      ]),
    )
    .max(200),
  defaultProvider: z.string().max(256).optional(),
  defaultModel: z.string().max(512).optional(),
  defaultThinkingLevel: z.string().max(32).optional(),
  enabledModels: z.array(z.string().max(256)).max(200).optional(),
  packages: z.array(z.string().max(1024)).max(200).optional(),
});

const ResourceRowSchema = z.object({
  kind: z.enum(['skill', 'extension', 'prompt-template', 'package']),
  name: z.string().min(1).max(256),
  scope: z.enum(['global', 'project']),
  status: z.enum(['active', 'disabled', 'incompatible', 'unknown']),
  fingerprint: z.string().min(1).max(128),
  provenance: z.string().min(1).max(256),
  capability: z.string().min(1).max(256),
  issues: z.array(z.string().max(256)).max(10),
});

export const ListResourcesResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('list_resources'),
  resources: z.array(ResourceRowSchema).max(500),
});

const MemoryRecordSchema = z.object({
  id: z.string().min(1).max(200),
  text: z.string().max(4000),
  revision: z.number().int().nonnegative(),
  updatedAt: z.string().min(1).max(64),
});

export const ListMemoryResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('list_memory'),
  records: z.array(MemoryRecordSchema).max(500),
});

export const UpdateMemoryResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('update_memory'),
  record: MemoryRecordSchema,
});

const FileEntrySchema = z.object({
  name: z.string().min(1).max(256),
  path: z.string().max(1024).optional(),
  handle: z.string().min(1).max(512),
  kind: z.enum(['file', 'directory']),
  sizeBytes: z.number().int().nonnegative().nullable(),
});
export const FileRootsResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_roots'),
  roots: z.array(FileEntrySchema).max(20),
});
export const FileListResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_list'),
  entries: z.array(FileEntrySchema).max(200),
});
export const FileReadResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_read'),
  handle: z.string().min(1).max(512),
  content: z.string().max(1_000_000),
  sizeBytes: z.number().int().nonnegative(),
});
export const FileWriteResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_write'),
  ok: z.boolean(),
});
export const FileReadBytesResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_read_bytes'),
  handle: z.string().min(1).max(512),
  data: z.string().max(1_400_000),
  sizeBytes: z.number().int().nonnegative(),
});
export const FileWriteBytesResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_write_bytes'),
  ok: z.boolean(),
});
export const FileCreateResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_create'),
  ok: z.boolean(),
  handle: z.string().min(1).max(512),
  name: z.string().min(1).max(256),
});
export const FileMoveResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_move'),
  ok: z.boolean(),
});
export const FileRemoveResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('file_remove'),
  ok: z.boolean(),
});
export const TerminalOpenResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('terminal_open'),
  ok: z.boolean(),
});
export const TerminalInputResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('terminal_input'),
  ok: z.boolean(),
});
export const TerminalCloseResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('terminal_close'),
  closed: z.boolean(),
});
export const TerminalActiveResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('terminal_active'),
  active: z.array(idSchema).max(20),
});
const TerminalOutputEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('output'),
    data: z.string().max(65_536),
    offset: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('exit'), exitCode: z.number().int() }),
]);
export const TerminalOutputResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('terminal_output'),
  events: z.array(TerminalOutputEventSchema).max(100),
  nextOffset: z.number().int().nonnegative(),
  exited: z.boolean(),
});
export const TerminalResizeResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('terminal_resize'),
  ok: z.boolean(),
});
export const MediaStageResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('media_stage'),
  id: z.string().min(1).max(200),
  taskId: idSchema,
  mimeType: z.string().min(1).max(100),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().min(1).max(64),
});
export const MediaReadResponseSchema = z.object({
  ...baseResponse,
  op: z.literal('media_read'),
  mimeType: z.string().min(1).max(100),
  dataBase64: z.string().min(1).max(4_000_000),
});

export const RunnerResponseSchema = z.discriminatedUnion('op', [
  RegisterResponseSchema,
  DiscoverResponseSchema,
  SubmitResponseSchema,
  AbortResponseSchema,
  EventsResponseSchema,
  ShutdownResponseSchema,
  GrantResponseSchema,
  DenyResponseSchema,
  ClearQueueResponseSchema,
  SshProbeResponseSchema,
  NewSessionResponseSchema,
  ArchiveSessionResponseSchema,
  ForkSessionResponseSchema,
  ListModelsResponseSchema,
  ListResourcesResponseSchema,
  ListMemoryResponseSchema,
  UpdateMemoryResponseSchema,
  FileRootsResponseSchema,
  FileListResponseSchema,
  FileReadResponseSchema,
  FileWriteResponseSchema,
  FileReadBytesResponseSchema,
  FileWriteBytesResponseSchema,
  FileCreateResponseSchema,
  FileMoveResponseSchema,
  FileRemoveResponseSchema,
  TerminalOpenResponseSchema,
  TerminalInputResponseSchema,
  TerminalCloseResponseSchema,
  TerminalActiveResponseSchema,
  TerminalOutputResponseSchema,
  TerminalResizeResponseSchema,
  MediaStageResponseSchema,
  MediaReadResponseSchema,
  SessionHistoryResponseSchema,
  SetEnabledModelsResponseSchema,
  SearchHistoryResponseSchema,
  GenerateTitleResponseSchema,
  SessionCommandResponseSchema,
  GitStatusResponseSchema,
  GitDiffResponseSchema,
  GitBranchesResponseSchema,
  GitCheckoutResponseSchema,
]);

export type RunnerResponse = z.infer<typeof RunnerResponseSchema>;

/* Streaming events. Each event carries a cursor that must
 * strictly increase within a run; duplicate cursors are rejected
 * by consumers (see validation.ts). */

const baseEvent = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  kind: z.literal('event'),
  runId: idSchema,
  cursor: cursorSchema,
  epoch: epochSchema,
};

export const RunStartedEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.started'),
  sessionId: idSchema,
});

export const RunDeltaEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.delta'),
  // `start` carries no text; `end` carries the full block (possibly
  // empty); only `delta` requires non-empty incremental text.
  text: z.string().max(LIMITS.maxPromptChars).optional(),
  phase: z.enum(['start', 'delta', 'end']).optional(),
  contentIndex: z.number().int().min(0).optional(),
});

export const RunToolEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.tool'),
  toolCallId: idSchema,
  name: idSchema,
  status: z.enum(['started', 'completed', 'failed']),
  /** Tool arguments as parsed by Pi (live browser display only). */
  args: z.unknown().optional(),
  /** Tool result payload on completion (live browser display only). */
  result: z.unknown().optional(),
});

/** Live thinking stream. Delivered to the browser only; never
 *  persisted as task output or execution events. */
export const RunThinkingEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.thinking'),
  text: z.string().max(LIMITS.maxPromptChars).optional(),
  phase: z.enum(['start', 'delta', 'end']).optional(),
  contentIndex: z.number().int().min(0).optional(),
});

/** Streaming tool-call argument construction (live only). */
export const RunToolcallEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.toolcall'),
  toolCallId: idSchema,
  toolName: idSchema,
  phase: z.enum(['start', 'delta', 'end']),
  delta: z.string().max(LIMITS.maxPromptChars).optional(),
  args: z.unknown().optional(),
  contentIndex: z.number().int().min(0).optional(),
});

/** Incremental tool progress (live only). */
export const RunToolUpdateEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.tool_update'),
  toolCallId: idSchema,
  toolName: idSchema,
  partialResult: z.unknown().optional(),
});

/** Extension UI dialog request forwarded for the browser to answer. */
export const RunExtensionUiEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.extension_ui'),
  request: z.record(z.string(), z.unknown()),
});

/** Assistant-message round boundaries (live only, no content
 *  payload). Pi restarts contentIndex at zero per round; these
 *  let the browser flush each round before indices are reused. */
export const RunMessageStartEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.message_start'),
});

export const RunMessageEndEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.message_end'),
  // Final per-round usage from the completed assistant
  // message; the control plane sums these across rounds.
  usage: z
    .object({
      input: z.number().optional(),
      output: z.number().optional(),
      cacheRead: z.number().optional(),
      cacheWrite: z.number().optional(),
      totalTokens: z.number().optional(),
    })
    .optional(),
});

export const RunDoneEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.done'),
  digest: digestSchema.optional(),
});

export const RunErrorEventSchema = z.object({
  ...baseEvent,
  type: z.literal('run.error'),
  code: idSchema,
  message: z.string().max(LIMITS.maxIdChars),
});

export const RunEventSchema = z.discriminatedUnion('type', [
  RunStartedEventSchema,
  RunDeltaEventSchema,
  RunToolEventSchema,
  RunThinkingEventSchema,
  RunToolcallEventSchema,
  RunToolUpdateEventSchema,
  RunExtensionUiEventSchema,
  RunMessageStartEventSchema,
  RunMessageEndEventSchema,
  RunDoneEventSchema,
  RunErrorEventSchema,
]);

export type RunEvent = z.infer<typeof RunEventSchema>;
