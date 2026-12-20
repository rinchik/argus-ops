import { describe, expect, it } from 'vitest';
import { TaskQueue } from '../src/tasks/queue.js';

describe('TaskQueue', () => {
  it('rejects invalid concurrency', () => {
    expect(() => new TaskQueue({ concurrency: 0 })).toThrow();
    expect(() => new TaskQueue({ concurrency: 1.5 })).toThrow();
  });

  it('dispatches in FIFO order', () => {
    const queue = new TaskQueue({ concurrency: 3 });
    queue.enqueue('a');
    queue.enqueue('b');
    queue.enqueue('c');
    expect(queue.dequeue()).toBe('a');
    expect(queue.dequeue()).toBe('b');
    expect(queue.dequeue()).toBe('c');
    expect(queue.dequeue()).toBeNull();
  });

  it('respects the concurrency cap', () => {
    const queue = new TaskQueue({ concurrency: 2 });
    queue.enqueue('a');
    queue.enqueue('b');
    queue.enqueue('c');
    expect(queue.dequeue()).toBe('a');
    expect(queue.dequeue()).toBe('b');
    expect(queue.dequeue()).toBeNull(); // cap reached
    expect(queue.pending()).toBe(1);
    queue.finish('a');
    expect(queue.dequeue()).toBe('c');
  });

  it('ignores duplicate enqueues', () => {
    const queue = new TaskQueue({ concurrency: 2 });
    queue.enqueue('a');
    queue.enqueue('a');
    expect(queue.pending()).toBe(1);
  });

  it('removes queued tasks (cancel before dispatch)', () => {
    const queue = new TaskQueue({ concurrency: 1 });
    queue.enqueue('a');
    queue.enqueue('b');
    queue.remove('a');
    expect(queue.waitingIds()).toEqual(['b']);
    expect(queue.dequeue()).toBe('b');
  });

  it('tracks depth and waiting ids', () => {
    const queue = new TaskQueue({ concurrency: 2 });
    queue.enqueue('a');
    queue.enqueue('b');
    queue.enqueue('c');
    queue.dequeue();
    expect(queue.depth()).toBe(3);
    expect(queue.activeCount()).toBe(1);
    expect(queue.pending()).toBe(2);
  });
});
