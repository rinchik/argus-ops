import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logging/logger.js';

function captureLogger(level: 'info' | 'debug' = 'info') {
  const lines: string[] = [];
  const logger = createLogger({
    level,
    service: 'test',
    sink: (line) => lines.push(line),
    now: () => new Date('2026-12-20T00:00:00.000Z'),
  });
  return { logger, lines };
}

describe('logger', () => {
  it('emits one JSON line per record with level filtering', () => {
    const { logger, lines } = captureLogger('info');
    logger.debug({ a: 1 }, 'hidden');
    logger.info({ a: 1 }, 'visible');
    logger.error({}, 'boom');
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(first['level']).toBe('info');
    expect(first['msg']).toBe('visible');
    expect(first['time']).toBe('2026-12-20T00:00:00.000Z');
    expect(first['service']).toBe('test');
  });

  it('redacts secrets inside logged fields and messages', () => {
    const { logger, lines } = captureLogger('info');
    logger.info(
      { token: 'abc1234567890abcdefghijklmno' },
      'using token=sk-abcdefghijklmnopqrstuvwx',
    );
    const line = lines[0]!;
    expect(line).not.toContain('abc1234567890abcdefghijklmno');
    expect(line).not.toContain('sk-abcdefghijklmnopqrstuvwx');
    expect(line).toContain('***redacted');
  });

  it('merges child logger defaults', () => {
    const { logger, lines } = captureLogger('info');
    const child = logger.child({ component: 'pi' });
    child.info({ taskId: 't1' }, 'hello');
    const record = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(record['component']).toBe('pi');
    expect(record['taskId']).toBe('t1');
  });

  it('does not throw on circular-ish plain objects', () => {
    const { logger, lines } = captureLogger('debug');
    logger.debug({ nested: { list: [1, 'two', null] } }, 'ok');
    expect(lines).toHaveLength(1);
  });
});
