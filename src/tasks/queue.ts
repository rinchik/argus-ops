/**
 * Durable task queue with bounded concurrency.
 *
 * The database (tasks table) is the authoritative durable store; this class
 * adds FIFO ordering and the concurrency cap on top of it. It is restarted
 * from the database after a crash, so nothing is ever lost by an in-memory
 * restart — queued tasks are simply re-enqueued in creation order.
 */

export interface TaskQueueOptions {
  /** Maximum number of tasks dispatched concurrently (>= 1). */
  readonly concurrency: number;
  /** Injected clock for tests. */
  readonly now?: () => number;
}

export class TaskQueue {
  private readonly waiting: string[] = [];
  private readonly active = new Set<string>();
  private readonly concurrency: number;

  constructor(options: TaskQueueOptions) {
    if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
      throw new Error(
        `TaskQueue concurrency must be a positive integer, got ${options.concurrency}`,
      );
    }
    this.concurrency = options.concurrency;
  }

  /** Enqueue a task id (FIFO by call order; duplicates are ignored). */
  enqueue(taskId: string): void {
    if (this.active.has(taskId) || this.waiting.includes(taskId)) return;
    this.waiting.push(taskId);
  }

  /**
   * Take the next task if capacity allows. Returns null when the queue is
   * empty or the concurrency cap is reached.
   */
  dequeue(): string | null {
    if (this.active.size >= this.concurrency) return null;
    const next = this.waiting.shift();
    if (next === undefined) return null;
    this.active.add(next);
    return next;
  }

  /** Mark a task as finished; frees one unit of concurrency. */
  finish(taskId: string): void {
    this.active.delete(taskId);
  }

  /** Remove a task that will never run (e.g. cancelled while queued). */
  remove(taskId: string): void {
    const index = this.waiting.indexOf(taskId);
    if (index !== -1) this.waiting.splice(index, 1);
    this.active.delete(taskId);
  }

  /** Number of tasks waiting to be dispatched. */
  pending(): number {
    return this.waiting.length;
  }

  /** Number of tasks currently dispatched. */
  activeCount(): number {
    return this.active.size;
  }

  /** Total observable depth (waiting + active). */
  depth(): number {
    return this.waiting.length + this.active.size;
  }

  /** Waiting task ids in FIFO order (test/observability helper). */
  waitingIds(): readonly string[] {
    return [...this.waiting];
  }
}
