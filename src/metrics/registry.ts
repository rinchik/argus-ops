/**
 * In-process metrics registry with Prometheus text-format exposition.
 *
 * Intentionally minimal: counters, gauges, and a duration summary. Enough
 * for the operational baseline and a clean drop-in path for a real
 * Prometheus scrape later (docs/architecture.md).
 */

export class MetricsRegistry {
  private readonly counters = new Map<string, Map<string, number>>();
  private readonly gauges = new Map<string, Map<string, number>>();
  private readonly durations = new Map<string, { count: number; sumMs: number }>();
  private readonly startedAtMs = Date.now();

  private key(name: string, labels: Record<string, string>): string {
    const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
    const labelPart =
      entries.length === 0
        ? ''
        : `{${entries.map(([k, v]) => `${k}="${escapeLabel(v)}"`).join(',')}}`;
    return `${name}${labelPart}`;
  }

  incCounter(name: string, labels: Record<string, string> = {}, delta = 1): void {
    const byLabels = this.counters.get(name) ?? new Map<string, number>();
    const k = this.key(name, labels);
    byLabels.set(k, (byLabels.get(k) ?? 0) + delta);
    this.counters.set(name, byLabels);
  }

  setGauge(name: string, value: number, labels: Record<string, string> = {}): void {
    const byLabels = this.gauges.get(name) ?? new Map<string, number>();
    byLabels.set(this.key(name, labels), value);
    this.gauges.set(name, byLabels);
  }

  deleteGauge(name: string, labels: Record<string, string> = {}): void {
    const byLabels = this.gauges.get(name);
    if (!byLabels) return;
    byLabels.delete(this.key(name, labels));
    if (byLabels.size === 0) this.gauges.delete(name);
  }

  observeDuration(name: string, durationMs: number, labels: Record<string, string> = {}): void {
    const k = this.key(name, labels);
    const entry = this.durations.get(k) ?? { count: 0, sumMs: 0 };
    entry.count += 1;
    entry.sumMs += durationMs;
    this.durations.set(k, entry);
  }

  /** Render all metrics in Prometheus text exposition format (v0.0.4). */
  expose(): string {
    const lines: string[] = [];
    lines.push('# TYPE argus_uptime_seconds gauge');
    lines.push(`argus_uptime_seconds ${(Date.now() - this.startedAtMs) / 1000}`);
    for (const [name, byLabels] of this.counters) {
      lines.push(`# TYPE ${name} counter`);
      for (const [k, v] of byLabels) lines.push(`${k} ${v}`);
    }
    for (const [name, byLabels] of this.gauges) {
      lines.push(`# TYPE ${name} gauge`);
      for (const [k, v] of byLabels) lines.push(`${k} ${v}`);
    }
    for (const [k, entry] of this.durations) {
      const base = k.replace(/\{.*\}$/, '');
      lines.push(`# TYPE ${base}_count counter`);
      lines.push(`${k.replace(base, `${base}_count`)} ${entry.count}`);
      lines.push(`# TYPE ${base}_sum gauge`);
      lines.push(`${k.replace(base, `${base}_sum`)} ${entry.sumMs / 1000}`);
    }
    return lines.join('\n') + '\n';
  }

  /** Test helper: snapshot values. */
  snapshot(): { counters: Record<string, number>; gauges: Record<string, number> } {
    const counters: Record<string, number> = {};
    const gauges: Record<string, number> = {};
    for (const byLabels of this.counters.values()) {
      for (const [k, v] of byLabels) counters[k] = v;
    }
    for (const byLabels of this.gauges.values()) {
      for (const [k, v] of byLabels) gauges[k] = v;
    }
    return { counters, gauges };
  }
}

function escapeLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}
