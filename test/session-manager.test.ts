import { describe, expect, it } from 'vitest';
import { SessionManager } from '../src/sessions/manager.js';

describe('SessionManager', () => {
  it('reports unknown-task when nothing was activated', () => {
    const manager = new SessionManager(60_000);
    expect(manager.inspect('t1', 'sess-1')).toBe('unknown-task');
  });

  it('reports active for the owning task within the TTL', () => {
    const manager = new SessionManager(60_000);
    manager.activate('t1', 'sess-1', 1_000);
    expect(manager.inspect('t1', 'sess-1', 30_000)).toBe('active');
  });

  it('reports expired once the idle TTL passes', () => {
    const manager = new SessionManager(60_000);
    manager.activate('t1', 'sess-1', 1_000);
    expect(manager.inspect('t1', 'sess-1', 62_000)).toBe('expired');
  });

  it('reports foreign-session when the Pi process session differs', () => {
    const manager = new SessionManager(60_000);
    manager.activate('t1', 'sess-1', 1_000);
    expect(manager.inspect('t1', 'sess-2', 2_000)).toBe('foreign-session');
    expect(manager.inspect('t1', null, 2_000)).toBe('foreign-session');
  });

  it('reports unknown-task when another task owns the session', () => {
    const manager = new SessionManager(60_000);
    manager.activate('t1', 'sess-1', 1_000);
    expect(manager.inspect('t2', 'sess-1', 2_000)).toBe('unknown-task');
  });

  it('touch refreshes the idle clock', () => {
    const manager = new SessionManager(60_000);
    manager.activate('t1', 'sess-1', 1_000);
    manager.touch(50_000);
    expect(manager.inspect('t1', 'sess-1', 100_000)).toBe('active');
    expect(manager.inspect('t1', 'sess-1', 120_000)).toBe('expired');
  });

  it('clear drops all state', () => {
    const manager = new SessionManager(60_000);
    manager.activate('t1', 'sess-1');
    manager.clear();
    expect(manager.current()).toBeNull();
    expect(manager.inspect('t1', 'sess-1')).toBe('unknown-task');
  });
});
