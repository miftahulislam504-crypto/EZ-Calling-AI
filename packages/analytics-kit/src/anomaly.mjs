import { mean, median, normalCdf, scaledMad } from './stats.mjs';

// Anomaly detection (plan 13.3): is the latest window unusual compared with the same workspace's own recent history?
// Two small, explainable tests. A rate is judged with a binomial z test against the pooled baseline, a value (cost, duration) with a median
// and a robust spread. Both need a minimum of data, a minimum size of change and a minimum sample, so a quiet hour never raises an alarm.

export const SENSITIVITY = Object.freeze({ low: { warn: 4, critical: 6 }, normal: { warn: 3, critical: 5 }, high: { warn: 2.5, critical: 4 } });

const severityOf = (z, level) => { const t = SENSITIVITY[level] ?? SENSITIVITY.normal; const a = Math.abs(z); return a >= t.critical ? 'critical' : a >= t.warn ? 'warning' : null; };
const round = (x, p = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** p) / 10 ** p : null);
const worse = (direction, delta) => direction === 'both' || (direction === 'up_is_bad' ? delta > 0 : delta < 0);

/**
 * `current`: { successes, n } of the window being judged. `baseline`: earlier windows of the same kind, [{ successes, n }].
 * Flags only when n and the baseline are large enough, the change is at least `minChange` (absolute share) and the direction is the bad one.
 */
export function detectRate({ current, baseline, direction = 'up_is_bad', sensitivity = 'normal', minN = 20, minBaselineN = 100, minBaselineWindows = 3, minChange = 0.1 }) {
  const baseN = baseline.reduce((s, b) => s + b.n, 0); const baseS = baseline.reduce((s, b) => s + b.successes, 0);
  const base = { current, baselineN: baseN, baselineWindows: baseline.length };
  if (current.n < minN) return { ...base, flagged: false, reason: 'too_few_calls' };
  if (baseN < minBaselineN || baseline.length < minBaselineWindows) return { ...base, flagged: false, reason: 'too_little_history' };
  const expected = baseS / baseN; const p0 = Math.min(Math.max(expected, 0.01), 0.99);
  const observed = current.successes / current.n; const change = observed - expected;
  const z = (observed - p0) / Math.sqrt((p0 * (1 - p0)) / current.n);
  const severity = severityOf(z, sensitivity);
  const flagged = Boolean(severity) && Math.abs(change) >= minChange && worse(direction, change);
  return { ...base, flagged, severity: flagged ? severity : null, observed: round(observed), expected: round(expected), change: round(change), z: round(z, 2), pValue: round(2 * (1 - normalCdf(Math.abs(z))), 6), reason: flagged ? null : 'within_normal_range' };
}

/** `value`: the latest number (for example cost per answered call). `baseline`: earlier numbers of the same kind. Needs `minPoints` of them. */
export function detectValue({ value, baseline, direction = 'up_is_bad', sensitivity = 'normal', minPoints = 7, minRelativeChange = 0.3 }) {
  const info = { baselinePoints: baseline.length };
  if (value === null || value === undefined || !Number.isFinite(value)) return { ...info, flagged: false, reason: 'no_value' };
  if (baseline.length < minPoints) return { ...info, flagged: false, reason: 'too_little_history' };
  const centre = median(baseline); const spread = Math.max(scaledMad(baseline) ?? 0, Math.abs(centre) * 0.05, 1e-9);
  const z = (value - centre) / spread; const relative = centre === 0 ? (value === 0 ? 0 : Infinity) : (value - centre) / Math.abs(centre);
  const severity = severityOf(z, sensitivity);
  const flagged = Boolean(severity) && Math.abs(relative) >= minRelativeChange && worse(direction, value - centre);
  return { ...info, flagged, severity: flagged ? severity : null, observed: round(value, 2), expected: round(centre, 2), change: Number.isFinite(relative) ? round(relative) : null, z: round(z, 2), average: round(mean(baseline), 2), reason: flagged ? null : 'within_normal_range' };
}
