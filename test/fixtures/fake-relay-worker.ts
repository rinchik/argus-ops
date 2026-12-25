import type { Store } from '../../src/db/store.js';
import {
  ackCommand,
  claimCommand,
  completeCommand,
  payloadDigest,
} from '../../src/bridge/commands.js';
import { appendEvent } from '../../src/bridge/events.js';

/**
 * In-process fake relay+worker for the synthetic 03.6 path.
 * Consumes bridge commands, journals events, and completes
 * commands — without spawning Pi or touching a real profile.
 */
export class FakeRelayWorker {
  private readonly store: Store;
  private timer: ReturnType<typeof setInterval> | undefined;
  private cursor = new Map<string, number>();
  starts = 0;

  constructor(store: Store) {
    this.store = store;
  }

  start(): void {
    this.timer = setInterval(() => this.pump(), 5);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private nextCursor(runId: string): number {
    const next = (this.cursor.get(runId) ?? 0) + 1;
    this.cursor.set(runId, next);
    return next;
  }

  private pump(): void {
    const command = claimCommand(this.store, 'fake-worker');
    if (!command) return;
    if (!ackCommand(this.store, command.id, 'fake-worker')) return;
    if (command.op === 'clear_queue') {
      // No-op for the fake: the queue is empty by construction.
      completeCommand(this.store, command.id, 'fake-worker', payloadDigest('fake-ok'));
      return;
    }
    if (command.op === 'abort') {
      appendEvent(this.store, {
        runId: command.run_id,
        cursor: this.nextCursor(command.run_id),
        type: 'run.aborted',
        payloadJson: '{}',
        epoch: command.epoch,
      });
    } else if (this.store.hasPendingBridgeCommand(command.run_id, 'abort')) {
      // An abort was queued while the submit was being handled:
      // the run never completes.
      appendEvent(this.store, {
        runId: command.run_id,
        cursor: this.nextCursor(command.run_id),
        type: 'run.aborted',
        payloadJson: '{}',
        epoch: command.epoch,
      });
    } else {
      this.starts += 1;
      appendEvent(this.store, {
        runId: command.run_id,
        cursor: this.nextCursor(command.run_id),
        type: 'run.started',
        payloadJson: '{}',
        epoch: command.epoch,
      });
      appendEvent(this.store, {
        runId: command.run_id,
        cursor: this.nextCursor(command.run_id),
        type: 'run.delta',
        payloadJson: JSON.stringify({ text: 'fake synthetic reply' }),
        epoch: command.epoch,
      });
      appendEvent(this.store, {
        runId: command.run_id,
        cursor: this.nextCursor(command.run_id),
        type: 'run.done',
        payloadJson: '{}',
        epoch: command.epoch,
      });
    }
    completeCommand(this.store, command.id, 'fake-worker', payloadDigest('fake-ok'));
  }
}
