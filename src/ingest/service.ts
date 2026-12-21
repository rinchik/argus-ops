import type { Logger } from '../logging/logger.js';
import type { Page, TaskRow, MessageKind } from '../db/store.js';
import type { CancelResult, SubmitResult } from '../tasks/manager.js';
import { parseCommand, helpText } from '../core/commands.js';

/**
 * Channel-agnostic ingest pipeline (Phase 6).
 *
 * One pipeline for every channel: conversation resolution -> command
 * parsing -> task operations -> interaction recording (ADR-0018) ->
 * reply. Adapters own only transport, authorization, and the `reply`
 * sink (which records outbound rows at their send choke point).
 */

export interface RecordMessageInput {
  readonly conversationId: string;
  readonly taskId: string | null;
  readonly role: 'user' | 'assistant' | 'system';
  readonly content: string;
  readonly direction: 'inbound' | 'outbound';
  readonly kind: MessageKind;
  readonly senderId?: string | null;
  readonly senderDisplayName?: string | null;
  readonly externalMessageId?: string | null;
  readonly sentAt?: string | null;
}

export interface SubmitInput {
  readonly conversationId: string;
  readonly source: string;
  readonly prompt: string;
  readonly notifyKey: string;
  readonly senderId?: string | null;
  readonly senderDisplayName?: string | null;
  readonly externalMessageId?: string | null;
  readonly sentAt?: string | null;
}

export interface TaskOperations {
  submit(input: SubmitInput): Promise<SubmitResult>;
  continueTask(input: SubmitInput, originalTaskId: string): Promise<SubmitResult>;
  cancel(taskId: string, notifyKey: string | null): Promise<CancelResult>;
  getTask(taskId: string): TaskRow | null;
  listTasksForConversation(conversationId: string, limit: number): Page<TaskRow>;
  createConversation(input: { source: string; channelId: string; guildId: string | null }): {
    id: string;
  };
  findConversation(source: string, channelId: string): { id: string } | null;
  /** Persist an interaction for the dashboard (ADR-0018). Best-effort:
   *  a recording failure must never block a reply. */
  recordMessage(input: RecordMessageInput): void;
}

export interface IngestInput {
  /** Channel identifier recorded as `source` (e.g. 'discord', 'web'). */
  readonly source: string;
  readonly externalChannelId: string;
  readonly externalGuildId: string | null;
  readonly senderId: string;
  readonly senderDisplayName: string | null;
  readonly externalMessageId: string;
  readonly sentAt: string;
  readonly text: string;
  readonly commandPrefix: string;
}

/** Adapter-supplied outbound sink; records the reply, then sends it. */
export type IngestReply = (
  conversationId: string,
  text: string,
  kind: MessageKind,
) => Promise<void>;

export class IngestService {
  constructor(
    private readonly ops: TaskOperations,
    private readonly logger: Logger,
  ) {}

  async handle(
    input: IngestInput,
    reply: IngestReply,
    onConversation?: (conversationId: string) => void,
  ): Promise<void> {
    const conversation =
      this.ops.findConversation(input.source, input.externalChannelId) ??
      this.ops.createConversation({
        source: input.source,
        channelId: input.externalChannelId,
        guildId: input.externalGuildId,
      });
    onConversation?.(conversation.id);

    const command = parseCommand(input.text, input.commandPrefix);
    const sender = {
      senderId: input.senderId,
      senderDisplayName: input.senderDisplayName,
      externalMessageId: input.externalMessageId,
      sentAt: input.sentAt,
    };
    // Command-only interactions (help/status/abort) are answered inline
    // and never create a task, so record the inbound here. Task-bound
    // inputs (plain messages, !continue) are recorded by TaskManager
    // against the created task — recording here too would duplicate them.
    if (command.kind === 'help' || command.kind === 'status' || command.kind === 'abort') {
      this.record({
        conversationId: conversation.id,
        taskId: null,
        role: 'user',
        content: input.text,
        direction: 'inbound',
        kind: 'command',
        ...sender,
      });
    }
    switch (command.kind) {
      case 'help':
        await reply(conversation.id, helpText(input.commandPrefix), 'command');
        return;
      case 'status': {
        const page = this.ops.listTasksForConversation(conversation.id, 10);
        if (page.items.length === 0) {
          await reply(conversation.id, 'No tasks yet for this conversation.', 'command');
          return;
        }
        const lines = page.items.map(
          (task) =>
            `${task.id}  ${task.status}  ${task.created_at}${task.error ? `  (${task.error})` : ''}`,
        );
        await reply(conversation.id, `Recent tasks:\n${lines.join('\n')}`, 'command');
        return;
      }
      case 'abort': {
        if (!command.taskId) {
          await reply(conversation.id, `Usage: ${input.commandPrefix}abort <taskId>`, 'command');
          return;
        }
        const task = this.ops.getTask(command.taskId);
        if (!task || task.conversation_id !== conversation.id) {
          await reply(
            conversation.id,
            `Task ${command.taskId} not found in this conversation.`,
            'command',
          );
          return;
        }
        const result = await this.ops.cancel(command.taskId, conversation.id);
        await reply(
          conversation.id,
          result.ok
            ? `Task ${command.taskId} cancellation requested.`
            : `Cannot cancel: ${result.reason}`,
          'command',
        );
        return;
      }
      case 'continue': {
        if (!command.taskId || !command.text) {
          await reply(
            conversation.id,
            `Usage: ${input.commandPrefix}continue <taskId> <message>`,
            'command',
          );
          return;
        }
        const task = this.ops.getTask(command.taskId);
        if (!task || task.conversation_id !== conversation.id) {
          await reply(
            conversation.id,
            `Task ${command.taskId} not found in this conversation.`,
            'command',
          );
          return;
        }
        await this.ops.continueTask(
          {
            conversationId: conversation.id,
            source: input.source,
            prompt: command.text,
            notifyKey: conversation.id,
            ...sender,
          },
          command.taskId,
        );
        return;
      }
      case 'message': {
        const text = command.text.trim();
        if (text.length === 0) return;
        await this.ops.submit({
          conversationId: conversation.id,
          source: input.source,
          prompt: text,
          notifyKey: conversation.id,
          ...sender,
        });
        return;
      }
    }
  }

  private record(input: RecordMessageInput): void {
    try {
      this.ops.recordMessage(input);
    } catch (err) {
      this.logger.warn(
        { err: err instanceof Error ? err.message : String(err), kind: input.kind },
        'failed to record interaction',
      );
    }
  }
}
