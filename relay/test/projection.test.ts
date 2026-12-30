import { describe, expect, it } from 'vitest';
import { EventProjector } from '../src/projection.js';

describe('EventProjector message boundaries', () => {
  it('passes run.message_start and run.message_end through', () => {
    const projector = new EventProjector();
    expect(projector.push('run-1', { type: 'run.message_start' })).toEqual([
      { type: 'run.message_start' },
    ]);
    expect(projector.push('run-1', { type: 'run.message_end' })).toEqual([
      { type: 'run.message_end' },
    ]);
  });

  it('still drops reasoning and unknown types', () => {
    const projector = new EventProjector();
    expect(projector.push('run-1', { type: 'run.reasoning', text: 'x' })).toEqual([]);
    expect(projector.push('run-1', { type: 'run.unknown' })).toEqual([]);
  });
});
