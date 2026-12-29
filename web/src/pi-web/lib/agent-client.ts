// Agent command transport (Argus port). Donor session ids are Argus
// opaque native-session refs. Every command runs in the worker
// through the typed session_command bridge (Pi RPC); nothing is
// simulated locally. Prompt submission creates a real task first,
// then the caller attaches to the live event stream.
import { forkNativeSession, sessionCommand, submitNativeTask } from '@/argus-api';

export class AgentCommandError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly accepted?: boolean,
  ) {
    super(message);
    this.name = 'AgentCommandError';
  }
}

export function isPromptRejectedError(error: unknown): error is AgentCommandError {
  return (
    error instanceof AgentCommandError &&
    error.code === 'prompt_rejected' &&
    error.accepted === false
  );
}

export async function sendAgentCommand<T = unknown>(
  sessionId: string,
  command: Record<string, unknown>,
): Promise<T> {
  const type = String(command['type'] ?? '');
  try {
    switch (type) {
      case 'prompt': {
        // Images are forwarded as real attachments: raw bytes go
        // to the media store first, then ids ride with the task.
        // The worker envelope caps a turn at ~1MB of image data.
        const images = Array.isArray(command['images'])
          ? (command['images'] as { data?: unknown; mimeType?: unknown }[])
          : [];
        let attachmentIds: string[] | undefined;
        if (images.length > 0) {
          const total = images.reduce((sum, img) => sum + String(img.data ?? '').length, 0);
          if (total > 900_000) {
            throw new AgentCommandError(
              'Attached images exceed the 900KB turn limit; attach smaller images',
              400,
              'attachment_too_large',
            );
          }
          attachmentIds = [];
          for (const [index, img] of images.entries()) {
            const data = typeof img.data === 'string' ? img.data : '';
            const mimeType = typeof img.mimeType === 'string' ? img.mimeType : 'image/png';
            if (!data) continue;
            const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            const response = await fetch('/v1/attachments', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'x-filename': `attachment-${index + 1}.${mimeType.split('/')[1] ?? 'bin'}`,
                Accept: 'application/json',
              },
              body: bytes,
            });
            if (!response.ok) {
              throw new AgentCommandError(
                `Attachment upload failed (${response.status})`,
                502,
                'upload_failed',
              );
            }
            const uploaded = (await response.json()) as { attachment?: { id?: string } };
            if (!uploaded.attachment?.id)
              throw new AgentCommandError('Attachment upload returned no id', 502, 'upload_failed');
            attachmentIds.push(uploaded.attachment.id);
          }
        }
        const result = await submitNativeTask({
          nativeSessionRef: sessionId,
          prompt: String(command['message'] ?? ''),
          ...(typeof command['provider'] === 'string' ? { provider: command['provider'] } : {}),
          ...(typeof command['modelId'] === 'string' ? { model: command['modelId'] } : {}),
          ...(typeof command['thinkingLevel'] === 'string'
            ? { thinking: command['thinkingLevel'] }
            : {}),
          // One key per logical send: retries reuse the same
          // key so a lost acknowledgment reconciles instead
          // of creating a second task.
          idempotencyKey:
            typeof command['idempotencyKey'] === 'string'
              ? command['idempotencyKey']
              : crypto.randomUUID(),
          ...(attachmentIds?.length ? { attachmentIds } : {}),
        });
        return { taskId: result.taskId, idempotent: result.idempotent } as T;
      }
      case 'fork': {
        const entryId = typeof command['entryId'] === 'string' ? command['entryId'] : undefined;
        const newSessionId = await forkNativeSession(sessionId, { entryId });
        return { newSessionId } as T;
      }
      case 'clone': {
        const newSessionId = await forkNativeSession(sessionId, { clone: true });
        return { newSessionId, cancelled: false } as T;
      }
      case 'fork_branch': {
        const entryId = typeof command['entryId'] === 'string' ? command['entryId'] : undefined;
        if (!entryId)
          throw new AgentCommandError('fork_branch requires entryId', 400, 'invalid_body');
        const newSessionId = await forkNativeSession(sessionId, { entryId, includeEntry: true });
        return { newSessionId, cancelled: false } as T;
      }
      default:
        return (await sessionCommand(sessionId, command)) as T;
    }
  } catch (error) {
    if (error instanceof AgentCommandError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new AgentCommandError(message, 503, 'command_failed', false);
  }
}
