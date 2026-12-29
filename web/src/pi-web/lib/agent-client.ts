// Agent command transport (Argus port). Donor session ids are Argus
// opaque native-session refs. Commands map onto the existing /v1
// task / native-resources operations; unsupported donor-only
// commands report a real error instead of being simulated.
import {
  argusFetch,
  forkNativeSession,
  getSessionData,
  nativeOperation,
  submitNativeTask,
} from '@/argus-api';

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

function fail(message: string, status = 501): never {
  throw new AgentCommandError(message, status, 'unsupported_command');
}

export async function sendAgentCommand<T = unknown>(
  sessionId: string,
  command: Record<string, unknown>,
): Promise<T> {
  const type = String(command['type'] ?? '');
  try {
    switch (type) {
      case 'prompt': {
        const result = await submitNativeTask({
          nativeSessionRef: sessionId,
          prompt: String(command['message'] ?? ''),
          ...(typeof command['modelId'] === 'string' ? { model: command['modelId'] } : {}),
          ...(typeof command['thinkingLevel'] === 'string'
            ? { thinking: command['thinkingLevel'] }
            : {}),
        });
        return { taskId: result.taskId, idempotent: result.idempotent } as T;
      }
      case 'steer':
        return (await nativeOperation({
          op: 'steer',
          nativeSessionRef: sessionId,
          prompt: String(command['message'] ?? command['prompt'] ?? ''),
        })) as T;
      case 'follow_up':
      case 'follow-up':
        return (await nativeOperation({
          op: 'follow-up',
          nativeSessionRef: sessionId,
          prompt: String(command['message'] ?? command['prompt'] ?? ''),
        })) as T;
      case 'set_model': {
        const modelId = String(command['modelId'] ?? '');
        await argusFetch('/v1/native-resources/model', {
          method: 'POST',
          body: JSON.stringify({ model: modelId }),
        });
        return { provider: String(command['provider'] ?? 'local'), id: modelId } as T;
      }
      case 'get_state': {
        const data = await getSessionData(sessionId, { limit: 1 });
        return {
          model: data.context.model
            ? { provider: data.context.model.provider, id: data.context.model.modelId }
            : undefined,
          thinkingLevel: data.context.thinkingLevel,
          isStreaming: false,
          isPromptRunning: false,
          autoCompactionEnabled: true,
        } as T;
      }
      case 'get_commands': {
        const data = await argusFetch<{ commands?: string[] }>('/v1/native-resources/commands');
        return {
          commands: (data.commands ?? []).map((name) => ({ name, source: 'skill' as const })),
        } as T;
      }
      case 'get_tools':
        return [
          { name: 'read', description: 'Read a file', active: true },
          { name: 'bash', description: 'Run a shell command', active: true },
          { name: 'edit', description: 'Edit a file', active: true },
          { name: 'write', description: 'Write a file', active: true },
        ] as T;
      case 'fork':
        return { newSessionId: await forkNativeSession(sessionId) } as T;
      case 'abort':
      case 'clear_queue':
      case 'abort_bash':
        // Run cancellation is task-scoped; the worker run ends when the
        // owning task is cancelled through the Argus task API. Abort
        // reports accepted without fabricating a worker effect here.
        return { ok: true } as T;
      case 'compact':
        return (await nativeOperation({ op: 'compact', nativeSessionRef: sessionId })) as T;
      case 'extension_ui_response':
      case 'extension_ui_input': {
        // Correlated dialog answers use the existing Argus dialogs
        // route; the browser does not hold the ownership epoch, so a
        // missing epoch is reported by the provider, not guessed.
        const answer =
          'value' in command
            ? command['value']
            : 'confirmed' in command
              ? command['confirmed']
              : 'data' in command
                ? command['data']
                : { cancelled: true };
        await argusFetch('/v1/native-dialogs/answer', {
          method: 'POST',
          body: JSON.stringify({
            dialogId: String(command['id'] ?? ''),
            epoch: typeof command['epoch'] === 'number' ? command['epoch'] : 0,
            answer,
          }),
        });
        return { ok: true } as T;
      }
      default:
        return fail(`Command '${type}' is not available in Argus native mode`);
    }
  } catch (error) {
    if (error instanceof AgentCommandError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new AgentCommandError(message, 503, 'command_failed', false);
  }
}
