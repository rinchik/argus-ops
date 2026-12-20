import { describe, expect, it } from 'vitest';
import { MetricsRegistry } from '../src/metrics/registry.js';

describe('MetricsRegistry', () => {
  it('tracks counters with labels', () => {
    const registry = new MetricsRegistry();
    registry.incCounter('argus_tasks_total', { status: 'completed' });
    registry.incCounter('argus_tasks_total', { status: 'completed' });
    registry.incCounter('argus_tasks_total', { status: 'failed' });
    const snap = registry.snapshot();
    expect(snap.counters['argus_tasks_total{status="completed"}']).toBe(2);
    expect(snap.counters['argus_tasks_total{status="failed"}']).toBe(1);
  });

  it('tracks gauges and deletes them', () => {
    const registry = new MetricsRegistry();
    registry.setGauge('argus_running_tasks', 2);
    expect(registry.snapshot().gauges['argus_running_tasks']).toBe(2);
    registry.setGauge('argus_running_tasks', 1);
    expect(registry.snapshot().gauges['argus_running_tasks']).toBe(1);
    registry.deleteGauge('argus_running_tasks');
    expect(registry.snapshot().gauges['argus_running_tasks']).toBeUndefined();
  });

  it('exposes prometheus text format', () => {
    const registry = new MetricsRegistry();
    registry.incCounter('argus_messages_total', { source: 'discord' }, 3);
    registry.setGauge('argus_queue_depth', 2);
    registry.observeDuration('argus_execution_duration_seconds', 1500, { status: 'completed' });
    const text = registry.expose();
    expect(text).toContain('# TYPE argus_uptime_seconds gauge');
    expect(text).toContain('argus_messages_total{source="discord"} 3');
    expect(text).toContain('argus_queue_depth 2');
    expect(text).toContain('argus_execution_duration_seconds_count{status="completed"} 1');
    expect(text).toContain('argus_execution_duration_seconds_sum{status="completed"} 1.5');
  });
});
