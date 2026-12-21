/**
 * TypeScript shapes for the Pi RPC protocol (verified against Pi 1.10.0
 * docs: docs/rpc.md, docs/rpc-commands.md, docs/json.md).
 *
 * Shapes are intentionally permissive where the protocol may evolve
 * (session events carry an open key set); consumers narrow at runtime.
 */

/** A command written to Pi's stdin. */
export interface PiCommand {
  readonly id?: string;
  readonly type: string;
  [key: string]: unknown;
}

/** A command response read from Pi's stdout. */
export interface PiCommandResponse<T = unknown> {
  readonly id?: string;
  readonly type: 'response';
  readonly command: string;
  readonly success: boolean;
  readonly data?: T;
  readonly error?: string;
}

/** Usage block as reported by the provider. */
export interface PiUsage {
  readonly input?: number;
  readonly output?: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
  readonly totalTokens?: number;
  readonly cost?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    total?: number;
  };
}

/** Content block of an assistant message. */
export interface PiContentBlock {
  readonly type: string;
  [key: string]: unknown;
}

export interface PiMessage {
  readonly role: string;
  readonly content: string | readonly PiContentBlock[];
  readonly stopReason?: string;
  readonly timestamp?: number;
  [key: string]: unknown;
}

export interface AvailableModelsResponseData {
  readonly models: readonly ModelSummary[];
}

export interface ModelSummary {
  readonly id: string;
  readonly provider: string;
  readonly name?: string;
  readonly api?: string;
  readonly reasoning?: boolean;
  readonly contextWindow?: number;
  readonly maxTokens?: number;
  /** Declared modalities, e.g. ['text', 'image'] for vision models. */
  readonly input?: readonly string[];
  [key: string]: unknown;
}

export interface PiCommandInfo {
  readonly name: string;
  readonly description?: string;
  /** 'extension' | 'prompt' | 'skill' */
  readonly source: string;
  readonly sourceInfo?: {
    readonly path?: string;
    readonly source?: string;
    readonly scope?: string;
    readonly origin?: string;
    readonly baseDir?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface CommandsResponseData {
  readonly commands: readonly PiCommandInfo[];
}

/** Any session event emitted on stdout during/after a run. */
export interface PiSessionEvent {
  readonly type: string;
  readonly usage?: PiUsage;
  readonly assistantMessageEvent?: {
    readonly type: string;
    readonly contentIndex?: number;
    readonly delta?: string;
    readonly content?: string;
    readonly id?: string;
    readonly toolName?: string;
    readonly toolCall?: unknown;
    readonly reason?: string;
    readonly error?: string;
  };
  readonly message?: PiMessage;
  readonly messages?: readonly PiMessage[];
  readonly toolCallId?: string;
  readonly toolName?: string;
  readonly args?: unknown;
  readonly partialResult?: unknown;
  readonly result?: unknown;
  readonly isError?: boolean;
  readonly durationMs?: number;
  readonly aborted?: boolean;
  readonly willRetry?: boolean;
  readonly [key: string]: unknown;
}

/** Image attachment for a prompt (Pi 1.10 RPC `images` field). */
export interface PiPromptImage {
  readonly type: 'image';
  /** Base64-encoded image data; transient at the RPC boundary only. */
  readonly data: string;
  readonly mimeType: string;
}

/** Dispositions reported by the prompt command. */
export type PromptDisposition = 'started' | 'queued' | 'handled';

export interface PromptResponseData {
  readonly disposition: PromptDisposition;
}

export interface NewSessionResponseData {
  readonly cancelled: boolean;
}

export interface StateResponseData {
  readonly model?: { id?: string; provider?: string; [key: string]: unknown };
  readonly thinkingLevel?: string;
  readonly isStreaming?: boolean;
  readonly sessionFile?: string;
  readonly sessionId?: string;
  readonly sessionName?: string;
  readonly messageCount?: number;
  readonly pendingMessageCount?: number;
  [key: string]: unknown;
}
