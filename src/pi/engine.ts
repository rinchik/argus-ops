import type {
  AvailableModelsResponseData,
  CommandsResponseData,
  NewSessionResponseData,
  PiPromptImage,
  PiSessionEvent,
  PromptResponseData,
  StateResponseData,
} from './protocol.js';

/**
 * The slice of the Pi integration the task engine depends on.
 *
 * Keeping this narrow means the task orchestrator never touches process
 * plumbing directly, and tests can substitute a fake with the same contract.
 * PiClient implements this interface.
 */

export interface PiProcessExitInfo {
  readonly code: number | null;
  readonly signal: string | null;
  readonly unexpected: boolean;
  readonly error?: string;
}

export interface PiEngine {
  /** Reset the active session (fresh model context). */
  newSession(): Promise<NewSessionResponseData>;
  /** Current session state. */
  getState(): Promise<StateResponseData>;
  /** Submit a prompt; resolves once accepted/queued/handled. Images are
   *  sent as Pi's `images` field and require a vision-declared model. */
  prompt(
    message: string,
    images?: readonly PiPromptImage[],
    options?: {
      sessionId?: string;
      modelId?: string;
      provider?: string;
      taskId?: string;
      thinkingLevel?: string;
    },
  ): Promise<PromptResponseData>;
  /** Resolve when the active run settles; rejects on timeout/exit. */
  waitForSettled(timeoutMs: number): Promise<{ aborted: boolean }>;
  /** Abort the current operation. */
  abort(): Promise<void>;
  /** Discoverable commands (extensions, prompt templates, skills). Optional. */
  getCommands?(): Promise<CommandsResponseData>;
  /** Configured models. Optional. */
  getAvailableModels?(): Promise<AvailableModelsResponseData>;
  isRunning(): boolean;
  on(event: 'event', listener: (event: PiSessionEvent) => void): unknown;
  off(event: 'event', listener: (event: PiSessionEvent) => void): unknown;
  on(event: 'exit', listener: (info: PiProcessExitInfo) => void): unknown;
  on(event: 'ready', listener: (info: { pid: number; restartAttempt: number }) => void): unknown;
}
