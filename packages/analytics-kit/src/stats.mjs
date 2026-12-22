// Small, dependable statistics for rates and counts. Everything here is pure and has no I/O.
// The advice built on top of it never claims more than the sample supports: every rate carries its sample size and an interval.

/** Standard normal cumulative distribution (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
export function normalCdf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Inverse of the normal CDF for the usual confidence levels, computed with the Acklam approximation. */
export function normalQuantile(p) {
  if (!(p > 0 && p < 1)) throw new RangeError('p must be between 0 and 1');
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const lo = 0.02425;
  if (p < lo) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - lo) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5; const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

const round = (x, places = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** places) / 10 ** places : null);
export const share = (n, d) => (d > 0 ? round(n / d) : null);

/** Wilson score interval for a share. Behaves well for small samples and rates near 0 or 1 (a plain normal interval does not). */
export function wilson(successes, n, confidence = 0.95) {
  if (!(n > 0)) return { n: 0, successes: 0, rate: null, low: null, high: null };
  const s = Math.min(Math.max(successes, 0), n);
  const z = normalQuantile(1 - (1 - confidence) / 2);
  const p = s / n; const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { n, successes: s, rate: round(p), low: round(Math.max(centre - half, 0)), high: round(Math.min(centre + half, 1)) };
}

/** How much a sample can be trusted: used as a label next to every rate and every piece of advice. */
export function confidenceLabel(n, { medium = 30, high = 100 } = {}) {
  if (!(n >= medium)) return 'low';
  return n >= high ? 'high' : 'medium';
}

/**
 * Two-sided test that two shares differ (pooled two-proportion z test), with a confidence interval for the difference b minus a.
 * `significant` is only true when both samples are non-empty, the difference is not zero and the p value is below alpha.
 */
export function twoProportionTest(aSuccess, aN, bSuccess, bN, { alpha = 0.05 } = {}) {
  if (!(aN > 0 && bN > 0)) return { aRate: share(aSuccess, aN), bRate: share(bSuccess, bN), difference: null, z: null, pValue: null, significant: false, ciLow: null, ciHigh: null };
  const pa = aSuccess / aN; const pb = bSuccess / bN; const pooled = (aSuccess + bSuccess) / (aN + bN);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / aN + 1 / bN));
  const z = se === 0 ? 0 : (pb - pa) / se;
  const pValue = se === 0 ? 1 : 2 * (1 - normalCdf(Math.abs(z)));
  const seDiff = Math.sqrt((pa * (1 - pa)) / aN + (pb * (1 - pb)) / bN);
  const zc = normalQuantile(1 - alpha / 2);
  return {
    aRate: round(pa), bRate: round(pb), difference: round(pb - pa), z: round(z, 3), pValue: round(pValue, 5), significant: pValue < alpha && pb !== pa,
    ciLow: round(pb - pa - zc * seDiff), ciHigh: round(pb - pa + zc * seDiff),
  };
}

/** Customers needed in each group to see a change of `minimumChange` (absolute, for example 0.05) in a share that starts near `baseRate`. */
export function sampleSizePerArm(baseRate, minimumChange, { alpha = 0.05, power = 0.8 } = {}) {
  const p1 = Math.min(Math.max(baseRate, 0.01), 0.99); const p2 = Math.min(Math.max(baseRate + minimumChange, 0.01), 0.99);
  if (p1 === p2) return null;
  const za = normalQuantile(1 - alpha / 2); const zb = normalQuantile(power); const pbar = (p1 + p2) / 2;
  const n = ((za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2) / ((p2 - p1) ** 2);
  return Math.ceil(n);
}

export const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** Median absolute deviation, scaled to be comparable with a standard deviation for roughly normal data. */
export function scaledMad(xs) {
  const m = median(xs); if (m === null) return null;
  return 1.4826 * median(xs.map((x) => Math.abs(x - m)));
}
export function stdev(xs) {
  if (xs.length < 2) return null; const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

/** Smallest k with P(Poisson(mean) <= k) >= probability. The number of busy lines of a phone system with random arrivals is Poisson distributed. */
export function poissonQuantile(meanValue, probability = 0.95) {
  if (!(meanValue > 0)) return 0;
  let k = 0; let term = Math.exp(-meanValue); let cumulative = term;
  while (cumulative < probability && k < 10_000) { k += 1; term *= meanValue / k; cumulative += term; }
  return k;
}
