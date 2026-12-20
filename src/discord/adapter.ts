import { Client, GatewayIntentBits, type Message } from 'discord.js';
import type { Logger } from '../logging/logger.js';
import type { MetricsRegistry } from '../metrics/registry.js';
import type { AdapterState, ChannelAdapter, ConversationKey, Notifier } from '../core/types.js';
import type { CancelResult, SubmitResult } from '../tasks/manager.js';
import type { Page, TaskRow } from '../db/store.js';
import { authorizeMessage, type Allowlists } from './authz.js';
import { parseCommand, HELP_TEXT } from './commands.js';
import { chunkMessage } from './format.js';

/**
 * Discord channel adapter.
 *
 * The only module that imports discord.js. It normalizes inbound messages,
 * enforces fail-closed allowlist authorization, maps control commands onto
 * task operations, and reports task outcomes back to the originating
 * channel. Raw reasoning, tool output, and logs are never sent here.
 */

export interface DiscordTaskOperations {
  submit(input: {
    conversationId: string;
    source: string;
    prompt: string;
    notifyKey: string;
  }): Promise<SubmitResult>;
  continueTask(
    input: { conversationId: string; source: string; prompt: string; notifyKey: string },
    originalTaskId: string,
  ): Promise<SubmitResult>;
  cancel(taskId: string, notifyKey: string | null): Promise<CancelResult>;
  getTask(taskId: string): TaskRow | null;
  listTasksForConversation(conversationId: string, limit: number): Page<TaskRow>;
  createConversation(input: { source: string; channelId: string; guildId: string | null }): {
    id: string;
  };
  findConversation(source: string, channelId: string): { id: string } | null;
}

export interface DiscordAdapterOptions {
  readonly token: string;
  readonly allowlists: Allowlists;
  readonly commandPrefix: string;
  readonly progressEnabled: boolean;
  readonly logger: Logger;
  readonly metrics: MetricsRegistry;
  readonly ops: DiscordTaskOperations;
}

export class DiscordAdapter implements ChannelAdapter, Notifier {
  private client: Client | null = null;
  private currentState: AdapterState = 'disabled';
  private readonly channels = new Map<
    ConversationKey,
    { send(content: string): Promise<unknown> }
  >();

  constructor(private readonly opts: DiscordAdapterOptions) {}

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
    try {
      await client.destroy();
    } catch {
      // Best effort.
    }
  }

  // --- Notifier -----------------------------------------------------------------

  async sendAck(conversationKey: ConversationKey, text: string): Promise<void> {
    await this.sendTo(conversationKey, text);
  }
  async sendProgress(conversationKey: ConversationKey, text: string): Promise<void> {
    if (!this.opts.progressEnabled) return;
    await this.sendTo(conversationKey, text);
  }
  async sendResult(conversationKey: ConversationKey, text: string): Promise<void> {
    await this.sendTo(conversationKey, text);
  }
  async sendError(conversationKey: ConversationKey, text: string): Promise<void> {
    await this.sendTo(conversationKey, text);
  }

  private async sendTo(conversationKey: ConversationKey, text: string): Promise<void> {
    const channel = this.resolveChannel(conversationKey);
    if (!channel) {
      this.opts.logger.warn({ conversationKey }, 'cannot deliver notification: channel unknown');
      return;
    }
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

  private resolveChannel(
    conversationKey: ConversationKey,
  ): { send(content: string): Promise<unknown> } | null {
    return this.channels.get(conversationKey) ?? null;
  }

  /** Register a channel for a conversation key (called when a message arrives). */
  registerChannel(
    conversationKey: ConversationKey,
    channel: { send(content: string): Promise<unknown> },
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
      // existence to unauthorized senders.
      this.opts.logger.debug(
        { reason: authz.reason, channelId: identity.channelId },
        'discord message denied',
      );
      return;
    }

    const conversation =
      this.opts.ops.findConversation('discord', identity.channelId) ??
      this.opts.ops.createConversation({
        source: 'discord',
        channelId: identity.channelId,
        guildId: identity.guildId,
      });
    // Some channel shapes (e.g. partial group DMs) cannot send; skip those.
    const channel = message.channel;
    if (typeof (channel as { send?: unknown }).send === 'function') {
      this.registerChannel(conversation.id, channel as { send(content: string): Promise<unknown> });
    }

    const command = parseCommand(message.content, this.opts.commandPrefix);
    switch (command.kind) {
      case 'help':
        await this.sendTo(conversation.id, HELP_TEXT);
        return;
      case 'status': {
        const page = this.opts.ops.listTasksForConversation(conversation.id, 10);
        if (page.items.length === 0) {
          await this.sendTo(conversation.id, 'No tasks yet for this conversation.');
          return;
        }
        const lines = page.items.map(
          (task) =>
            `${task.id}  ${task.status}  ${task.created_at}${task.error ? `  (${task.error})` : ''}`,
        );
        await this.sendTo(conversation.id, `Recent tasks:\n${lines.join('\n')}`);
        return;
      }
      case 'abort': {
        if (!command.taskId) {
          await this.sendTo(conversation.id, `Usage: ${this.opts.commandPrefix}abort <taskId>`);
          return;
        }
        const task = this.opts.ops.getTask(command.taskId);
        if (!task || task.conversation_id !== conversation.id) {
          await this.sendTo(
            conversation.id,
            `Task ${command.taskId} not found in this conversation.`,
          );
          return;
        }
        const result = await this.opts.ops.cancel(command.taskId, conversation.id);
        await this.sendTo(
          conversation.id,
          result.ok
            ? `Task ${command.taskId} cancellation requested.`
            : `Cannot cancel: ${result.reason}`,
        );
        return;
      }
      case 'continue': {
        if (!command.taskId || !command.text) {
          await this.sendTo(
            conversation.id,
            `Usage: ${this.opts.commandPrefix}continue <taskId> <message>`,
          );
          return;
        }
        const task = this.opts.ops.getTask(command.taskId);
        if (!task || task.conversation_id !== conversation.id) {
          await this.sendTo(
            conversation.id,
            `Task ${command.taskId} not found in this conversation.`,
          );
          return;
        }
        await this.opts.ops.continueTask(
          {
            conversationId: conversation.id,
            source: 'discord',
            prompt: command.text,
            notifyKey: conversation.id,
          },
          command.taskId,
        );
        return;
      }
      case 'message': {
        const text = command.text.trim();
        if (text.length === 0) return;
        await this.opts.ops.submit({
          conversationId: conversation.id,
          source: 'discord',
          prompt: text,
          notifyKey: conversation.id,
        });
        return;
      }
    }
  }
}
