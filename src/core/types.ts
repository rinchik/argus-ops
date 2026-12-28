/**
 * Core domain types shared across modules.
 *
 * The Discord adapter and any future channel adapter speak this vocabulary;
 * the agent engine never imports discord.js.
 */

/** A stored attachment referenced by an inbound message (bytes live in
 *  the media file store, never in this type or in message text). */
export interface AttachmentRef {
  /** Content-addressed media id (sha256 + extension). */
  readonly id: string;
  readonly filename: string;
  /** Sniffed MIME type (never a client-supplied Content-Type alone). */
  readonly mimeType: string;
  readonly sizeBytes: number;
}

/** A message received from any communication channel, normalized. */
export interface InboundMessage {
  /** Channel-provided stable message id. */
  readonly id: string;
  /** Raw text content. Treated as UNTRUSTED input everywhere downstream. */
  readonly text: string;
  /** Stored attachments accompanying the message, if any. */
  readonly attachments?: readonly AttachmentRef[];
  /** Author identity as reported by the channel. */
  readonly authorId: string;
  readonly authorName: string;
  /** True when the author is a bot (we must never respond to bots). */
  readonly isBot: boolean;
  /** Channel/container the message arrived in. */
  readonly channelId: string;
  /** Guild/server the channel belongs to, when the channel model has one. */
  readonly guildId: string | null;
  /** Epoch milliseconds at which the message was received. */
  readonly receivedAt: number;
}

/** Result of authorizing an inbound message. */
export type AuthorizationResult =
  { readonly allowed: true } | { readonly allowed: false; readonly reason: string };

/**
 * Outbound sink used by the task engine to report back to a channel.
 * Implementations must handle channel-specific limits (e.g. message length).
 */
export interface Notifier {
  /** Acknowledge that a task was accepted. */
  sendAck(conversationKey: string, text: string): Promise<void>;
  /** Report intermediate progress (never raw reasoning or tool output). */
  sendProgress(conversationKey: string, text: string): Promise<void>;
  /** Report the final assistant response. */
  sendResult(conversationKey: string, text: string): Promise<void>;
  /** Report the final assistant response with stored media (Phase 11).
   *  Optional: adapters without media support fall back to sendResult. */
  sendMedia?(
    conversationKey: string,
    text: string,
    attachments: readonly AttachmentRef[],
  ): Promise<void>;
  /** Report a failure or cancellation. */
  sendError(conversationKey: string, text: string): Promise<void>;
}

/** A channel adapter: receives inbound messages, reports task outcomes. */
export interface ChannelAdapter {
  /** Start the adapter. Resolves once the adapter is connected/ready. */
  start(): Promise<void>;
  /** Stop the adapter gracefully. */
  stop(): Promise<void>;
  /** Current connection state for operational status and metrics. */
  state(): AdapterState;
}

export type AdapterState = 'disabled' | 'starting' | 'connected' | 'error' | 'stopped';

/** Stable key used by the notifier to route messages back to a channel. */
export type ConversationKey = string;
