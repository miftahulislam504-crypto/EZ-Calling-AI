const escapeLabel = (v) => String(v).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
const MAX_SERIES = 1000;

function labelKey(labelNames, labels = {}) {
  return labelNames.map((n) => `${n}=${labels[n] ?? ''}`).join('|');
}

function formatLabels(labelNames, key, extra = '') {
  const parts = key === '' ? [] : key.split('|').map((pair) => { const i = pair.indexOf('='); return `${pair.slice(0, i)}="${escapeLabel(pair.slice(i + 1))}"`; });
  if (extra) parts.push(extra);
  return parts.length ? `{${parts.join(',')}}` : '';
}

/** Prometheus-compatible in-process metrics registry. */
export function createMetrics() {
  const metrics = new Map();
  const register = (type, name, help, labelNames = [], extra = {}) => {
    if (metrics.has(name)) throw new Error(`metric already registered: ${name}`);
    const metric = { type, name, help, labelNames, series: new Map(), dropped: 0, ...extra };
    metrics.set(name, metric);
    return metric;
  };
  const slot = (metric, labels, init) => {
    const key = labelKey(metric.labelNames, labels);
    if (!metric.series.has(key)) {
      if (metric.series.size >= MAX_SERIES) { metric.dropped += 1; return null; } // cardinality guard
      metric.series.set(key, init());
    }
    return metric.series.get(key);
  };

  return {
    counter(name, help, labelNames = []) {
      const m = register('counter', name, help, labelNames);
      return { inc(labels, amount = 1) { const s = slot(m, labels, () => ({ value: 0 })); if (s) s.value += amount; } };
    },
    gauge(name, help, labelNames = []) {
      const m = register('gauge', name, help, labelNames);
      return {
        set(labels, value) { const s = slot(m, labels, () => ({ value: 0 })); if (s) s.value = value; },
        inc(labels, amount = 1) { const s = slot(m, labels, () => ({ value: 0 })); if (s) s.value += amount; },
        dec(labels, amount = 1) { const s = slot(m, labels, () => ({ value: 0 })); if (s) s.value -= amount; },
      };
    },
    histogram(name, help, labelNames = [], buckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]) {
      const m = register('histogram', name, help, labelNames, { buckets });
      return {
        observe(labels, value) {
          const s = slot(m, labels, () => ({ counts: new Array(buckets.length).fill(0), sum: 0, count: 0 }));
          if (!s) return;
          buckets.forEach((b, i) => { if (value <= b) s.counts[i] += 1; });
          s.sum += value; s.count += 1;
        },
      };
    },
    /** Value of one series (test helper and health summaries). */
    read(name, labels = {}) {
      const m = metrics.get(name);
      const s = m?.series.get(labelKey(m.labelNames, labels));
      return s ? (s.value ?? s.count) : 0;
    },
    render() {
      const lines = [];
      for (const m of metrics.values()) {
        lines.push(`# HELP ${m.name} ${m.help}`, `# TYPE ${m.name} ${m.type}`);
        for (const [key, s] of m.series) {
          if (m.type === 'histogram') {
            m.buckets.forEach((b, i) => lines.push(`${m.name}_bucket${formatLabels(m.labelNames, key, `le="${b}"`)} ${s.counts[i]}`));
            lines.push(`${m.name}_bucket${formatLabels(m.labelNames, key, 'le="+Inf"')} ${s.count}`);
            lines.push(`${m.name}_sum${formatLabels(m.labelNames, key)} ${s.sum}`, `${m.name}_count${formatLabels(m.labelNames, key)} ${s.count}`);
          } else lines.push(`${m.name}${formatLabels(m.labelNames, key)} ${s.value}`);
        }
      }
      return `${lines.join('\n')}\n`;
    },
  };
}
