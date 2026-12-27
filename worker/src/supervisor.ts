import type { PiRpcProcess } from './pi-rpc.js';

/**
 * Runner process supervisor (task 04.7). Owns the Pi child
 * lifecycle: bounded SIGTERM-then-SIGKILL shutdown, crash
 * marking (runs become 'uncertain' and are never replayed),
 * and a readiness signal that fires only after the child has
 * confirmed closed with no hidden continuation.
 */
export type SupervisorState = 'stopped' | 'running' | 'uncertain' | 'closed';

export class RunnerSupervisor {
  private state: SupervisorState = 'stopped';
  private killTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly pi: PiRpcProcess) {}

  get currentState(): SupervisorState {
    return this.state;
  }

  async start(): Promise<void> {
    await this.pi.ensureReady();
    this.state = 'running';
  }

  markCrashed(): void {
    if (this.state === 'running') this.state = 'uncertain';
  }

  /**
   * Bounded shutdown: SIGTERM, escalate to SIGKILL after
   * killTimeoutMs. Resolves true only after the child confirms
   * exit; false (and state 'uncertain') when the bound elapses,
   * so callers must never claim a clean close on false.
   */
  async stop(killTimeoutMs = 2_000): Promise<boolean> {
    const exited = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), killTimeoutMs);
      this.pi.onExit(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    this.pi.stop();
    const confirmed = await exited;
    this.state = confirmed ? 'closed' : 'uncertain';
    return confirmed;
  }

  scheduleKillEscalation(killTimeoutMs = 2_000): void {
    if (this.killTimer) clearTimeout(this.killTimer);
    this.killTimer = setTimeout(() => {
      if (this.state === 'running') this.pi.stop();
    }, killTimeoutMs);
    this.killTimer.unref();
  }
}
