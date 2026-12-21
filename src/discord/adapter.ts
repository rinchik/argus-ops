import { AttachmentBuilder, Client, GatewayIntentBits, type Message } from 'discord.js';
import type { Logger } from '../logging/logger.js';
import type { MetricsRegistry } from '../metrics/registry.js';
import type {
  AdapterState,
  AttachmentRef,
  ChannelAdapter,
  ConversationKey,
  Notifier,
} from '../core/types.js';
import type { MessageKind } from '../db/store.js';
import type { NotifierRegistry } from '../core/notifier-registry.js';
import { IngestService, type TaskOperations, type RecordMessageInput } from '../ingest/service.js';
import { authorizeMessage, type Allowlists } from './authz.js';
import { chunkMessage } from './format.js';
import { MAX_ATTACHMENTS_PER_MESSAGE, type MediaStore } from '../media/store.js';

/**
 * Discord channel adapter.
 *
 * The only module that imports discord.js. It owns transport only:
 * fail-closed allowlist authorization, translation of discord.js
 * messages into the shared ingest pipeline (Phase 6), and outbound
 * rendering via `Notifier` (the send choke point that records every
 * reply, ADR-0018). Command handling lives in `IngestService`.
 * Raw reasoning, tool output, and logs are never sent here.
 */

/** Kept for callers that used the Discord-scoped name. */
export type DiscordTaskOperations = TaskOperations;
export type { RecordMessageInput };

export interface DiscordAdapterOptions {
  readonly token: string;
  readonly allowlists: Allowlists;
  readonly commandPrefix: string;
  readonly progressEnabled: boolean;
  readonly logger: Logger;
  readonly metrics: MetricsRegistry;
  readonly ops: TaskOperations;
  /** Shared ingest pipeline; constructed from `ops` when omitted. */
  readonly ingest?: IngestService;
  /** When set, this adapter registers itself per conversation on inbound. */
  readonly notifierRegistry?: NotifierRegistry;
  /** Phase 10: download authorized attachments into the media store. */
  readonly mediaStore?: MediaStore;
}

export class DiscordAdapter implements ChannelAdapter, Notifier {
  private client: Client | null = null;
  private currentState: AdapterState = 'disabled';
  private readonly channels = new Map<
    ConversationKey,
    { send(content: string | { files: AttachmentBuilder[] }): Promise<unknown> }
  >();
  private readonly ingest: IngestService;

  constructor(private readonly opts: DiscordAdapterOptions) {
    this.ingest = opts.ingest ?? new IngestService(opts.ops, opts.logger);
  }

  state(): AdapterState {
    return this.currentState;
  }

  async start(): Promise<void> {
    if (this.client) return;
    this.currentState = 'starting';
    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
      ],
    });
    this.client = client;

    client.on('clientReady', (readyClient) => {
      this.currentState = 'connected';
      this.opts.metrics.setGauge('argus_discord_connected', 1);
      this.opts.logger.info({ user: readyClient.user?.tag }, 'discord connected');
    });
    client.on('error', (err) => {
      this.currentState = 'error';
      this.opts.metrics.setGauge('argus_discord_connected', 0);
      this.opts.logger.error({ err: err.message }, 'discord client error');
    });
    client.on('messageCreate', (message) => {
      void this.onMessage(message).catch((err: unknown) => {
        this.opts.logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          'discord message handling failed',
        );
      });
    });

    try {
      await client.login(this.opts.token);
    } catch (err) {
      this.currentState = 'error';
      this.opts.metrics.setGauge('argus_discord_connected', 0);
      this.opts.logger.error(
        { err: err instanceof Error ? err.message : String(err) },
        'discord login failed',
      );
      throw err;
    }
  }

  async stop(): Promise<void> {
    const client = this.client;
    if (!client) return;
    this.client = null;
    this.currentState = 'stopped';
    this.opts.metrics.setGauge('argus_discord_connected', 0);
    this.opts.notifierRegistry?.unregisterNotifier(this);
    try {
      await client.destroy();
    } catch {
      // Best effort.
    }
  }

  // --- Notifier -----------------------------------------------------------------

  async sendAck(conversationKey: ConversationKey, text: string): Promise<void> {
    await this.sendTo(conversationKey, text, 'ack');
  }
  async sendProgress(conversationKey: ConversationKey, text: string): Promise<void> {
    if (!this.opts.progressEnabled) return;
    await this.sendTo(conversationKey, text, 'progress');
  }
  async sendResult(conversationKey: ConversationKey, text: string): Promise<void> {
    await this.sendTo(conversationKey, text, 'result');
  }
  async sendError(conversationKey: ConversationKey, text: string): Promise<void> {
    await this.sendTo(conversationKey, text, 'error');
  }

  /** Phase 11: text reply plus native Discord file attachments. */
  async sendMedia(
    conversationKey: ConversationKey,
    text: string,
    attachments: readonly AttachmentRef[],
  ): Promise<void> {
    await this.sendTo(conversationKey, text, 'result');
    if (!this.opts.mediaStore || attachments.length === 0) return;
    const channel = this.resolveChannel(conversationKey);
    if (!channel) return;
    for (const attachment of attachments) {
      const read = this.opts.mediaStore.read(attachment.id);
      if (!read) continue;
      try {
        await channel.send({
          files: [new AttachmentBuilder(read.data, { name: attachment.filename })],
        });
      } catch (err) {
        this.opts.logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          'discord attachment send failed',
        );
      }
    }
  }

  private async sendTo(
    conversationKey: ConversationKey,
    text: string,
    kind: MessageKind = 'result',
  ): Promise<void> {
    const channel = this.resolveChannel(conversationKey);
    if (!channel) {
      this.opts.logger.warn({ conversationKey }, 'cannot deliver notification: channel unknown');
      return;
    }
    // Record once per logical reply (not per chunk), only once delivery is
    // possible — a recorded reply that never left the container would lie.
    this.record({
      conversationId: conversationKey,
      taskId: null,
      role: 'assistant',
      content: text,
      direction: 'outbound',
      kind,
      senderDisplayName: 'Argus Ops',
    });
    for (const chunk of chunkMessage(text)) {
      try {
        await channel.send(chunk);
      } catch (err) {
        this.opts.logger.error(
          { err: err instanceof Error ? err.message : String(err) },
          'discord send failed',
        );
      }
    }
  }

  /** Download authorized attachments into the media store (Phase 10).
   *  Fail-closed per file: a bad/oversized/unfetchable attachment is
   *  skipped with a sanitized warning, never blocks the text. */
  private async downloadAttachments(message: Message): Promise<AttachmentRef[] | undefined> {
    if (!this.opts.mediaStore || message.attachments.size === 0) return undefined;
    const refs: AttachmentRef[] = [];
    for (const attachment of message.attachments.values()) {
      if (refs.length >= MAX_ATTACHMENTS_PER_MESSAGE) break;
      try {
        const response = await fetch(attachment.url, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`download returned ${response.status}`);
        const data = Buffer.from(await response.arrayBuffer());
        const stored = this.opts.mediaStore.save(data, attachment.name, 'discord');
        refs.push({
          id: stored.id,
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
        });
      } catch (err) {
        this.opts.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'discord attachment download/store failed; skipping attachment',
        );
      }
    }
    return refs.length > 0 ? refs : undefined;
  }

  private record(input: RecordMessageInput): void {
    try {
      this.opts.ops.recordMessage(input);
    } catch (err) {
      this.opts.logger.warn(
        { err: err instanceof Error ? err.message : String(err), kind: input.kind },
        'failed to record interaction',
      );
    }
  }

  private resolveChannel(
    conversationKey: ConversationKey,
  ): { send(content: string | { files: AttachmentBuilder[] }): Promise<unknown> } | null {
    return this.channels.get(conversationKey) ?? null;
  }

  /** Register a channel for a conversation key (called when a message arrives). */
  registerChannel(
    conversationKey: ConversationKey,
    channel: { send(content: string | { files: AttachmentBuilder[] }): Promise<unknown> },
  ): void {
    this.channels.set(conversationKey, channel);
  }

  // --- inbound handling -----------------------------------------------------------

  private async onMessage(message: Message): Promise<void> {
    // Loop prevention: never react to bots (including ourselves).
    if (message.author.bot) return;

    const identity = {
      guildId: message.guild?.id ?? null,
      channelId: message.channelId,
      authorId: message.author.id,
      isBot: message.author.bot,
    };
    const authz = authorizeMessage(identity, this.opts.allowlists);
    if (!authz.allowed) {
      // Fail-closed: log and stay silent. Replying would leak the bot's
      // existence to unauthorized senders. Denied messages record nothing
      // (plan D2 default).
      this.opts.logger.debug(
        { reason: authz.reason, channelId: identity.channelId },
        'discord message denied',
      );
      return;
    }

    // Some channel shapes (e.g. partial group DMs) cannot send; skip those.
    const channel = message.channel;
    const sendable =
      typeof (channel as { send?: unknown }).send === 'function'
        ? (channel as { send(content: string | { files: AttachmentBuilder[] }): Promise<unknown> })
        : null;
    // Phase 10: download attachments only after authorization passes.
    const attachments = await this.downloadAttachments(message);
    await this.ingest.handle(
      {
        source: 'discord',
        externalChannelId: identity.channelId,
        externalGuildId: identity.guildId,
        senderId: message.author.id,
        senderDisplayName: message.author.displayName ?? message.author.username,
        externalMessageId: message.id,
        sentAt: message.createdAt.toISOString(),
        text: message.content,
        commandPrefix: this.opts.commandPrefix,
        attachments,
      },
      (conversationId, text, kind) => this.sendTo(conversationId, text, kind),
      (conversationId) => {
        if (sendable) this.registerChannel(conversationId, sendable);
        this.opts.notifierRegistry?.register(conversationId, this);
      },
    );
  }
}
