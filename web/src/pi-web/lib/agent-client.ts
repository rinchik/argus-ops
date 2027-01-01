// Agent command transport (Argus port). Donor session ids are Argus
// opaque native-session refs. Every command runs in the worker
// through the typed session_command bridge (Pi RPC); nothing is
// simulated locally. Prompt submission creates a real task first,
// then the caller attaches to the live event stream.
import {
  forkNativeSession,
  sessionCommand,
  storedAuthHeaders,
  submitNativeTask,
} from '@/argus-api';
import { ArgusApiError } from '@/argus-api';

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
  // Definite rejection: the server (or a pre-dispatch upload)
  // answered that no task was created. Any AgentCommandError
  // flagged accepted=false qualifies — not only one code — so
  // HTTP 400/403/404/409 restore the draft instead of being
  // treated as uncertain delivery.
  return error instanceof AgentCommandError && error.accepted === false;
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
              false,
            );
          }
          attachmentIds = [];
          for (const [index, img] of images.entries()) {
            const data = typeof img.data === 'string' ? img.data : '';
            const mimeType = typeof img.mimeType === 'string' ? img.mimeType : 'image/png';
            if (!data) continue;
            let bytes: Uint8Array<ArrayBuffer>;
            try {
              bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            } catch {
              // Invalid image bytes: no task exists yet, so this
              // is a definite rejection with an actionable error.
              throw new AgentCommandError(
                `Attachment ${index + 1} is not valid image data; remove it and try again`,
                400,
                'invalid_attachment',
                false,
              );
            }
            let response: Response;
            try {
              response = await fetch('/v1/attachments', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/octet-stream',
                  'x-filename': `attachment-${index + 1}.${mimeType.split('/')[1] ?? 'bin'}`,
                  Accept: 'application/json',
                  ...storedAuthHeaders(),
                },
                body: bytes,
              });
            } catch {
              // Upload precedes task creation: no task can exist
              // yet, so a dropped upload connection is definite
              // (not an ambiguous task submission).
              throw new AgentCommandError(
                'Attachment upload connection failed; the message was not sent',
                502,
                'upload_failed',
                false,
              );
            }
            if (!response.ok) {
              // Upload precedes task creation: definitely not accepted.
              throw new AgentCommandError(
                `Attachment upload failed (${response.status})`,
                502,
                'upload_failed',
                false,
              );
            }
            let uploaded: { attachment?: { id?: string } };
            try {
              uploaded = (await response.json()) as { attachment?: { id?: string } };
            } catch {
              throw new AgentCommandError(
                'Attachment upload returned an unreadable response; the message was not sent',
                502,
                'upload_failed',
                false,
              );
            }
            if (!uploaded.attachment?.id)
              throw new AgentCommandError(
                'Attachment upload returned no id',
                502,
                'upload_failed',
                false,
              );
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
    if (error instanceof ArgusApiError) {
      // Preserve the real status/code/message. 4xx means the
      // server definitely did not create a task; 5xx and
      // transport loss stay uncertain (accepted undefined).
      throw new AgentCommandError(
        error.message,
        error.status,
        error.code,
        error.status >= 400 && error.status < 500 ? false : undefined,
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new AgentCommandError(message, 503, 'command_failed', undefined);
  }
}
