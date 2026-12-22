import { mean, poissonQuantile, stdev } from './stats.mjs';

// Forecasting call volume and provider capacity (plan 13.3). A seasonal estimate (same weekday in recent weeks, recent weeks counting more)
// plus what is already scheduled. It is a planning aid with an honest band, not a promise.

/**
 * `daily`: history, oldest first, [{ date, weekday, count }]. `future`: days to forecast, [{ date, weekday }]. `scheduled`: { [date]: count } already booked.
 * Returns each day with an expected number and an 80 percent band; booked work is a floor, because it will certainly be attempted.
 */
export function forecastVolume({ daily, future, scheduled = {}, weeksBack = 6 }) {
  const byWeekday = new Map();
  for (const d of daily) { const list = byWeekday.get(d.weekday) ?? []; list.push(d.count); byWeekday.set(d.weekday, list); }
  const overall = mean(daily.map((d) => d.count));
  const recent = daily.slice(-7).map((d) => d.count); const before = daily.slice(-14, -7).map((d) => d.count);
  const trend = recent.length === 7 && before.length === 7 && mean(before) > 0 ? Math.round((mean(recent) / mean(before)) * 100) / 100 : null;
  const weeks = Math.floor(daily.length / 7);
  const days = future.map((f) => {
    const samples = (byWeekday.get(f.weekday) ?? []).slice(-weeksBack);
    const weights = samples.map((_, i) => i + 1); const wsum = weights.reduce((s, w) => s + w, 0);
    const base = samples.length ? samples.reduce((s, x, i) => s + x * weights[i], 0) / wsum : (overall ?? 0);
    const sd = Math.max(samples.length > 1 ? stdev(samples) : 0, Math.sqrt(Math.max(base, 0)));
    const booked = scheduled[f.date] ?? 0;
    const expected = Math.max(base, booked);
    return { date: f.date, weekday: f.weekday, expected: Math.round(expected), low: Math.round(Math.max(base - 1.28 * sd, booked, 0)), high: Math.round(Math.max(base + 1.28 * sd, booked)), scheduled: booked, samples: samples.length };
  });
  return { days, trend, historyDays: daily.length, confidence: weeks >= 4 ? 'high' : weeks >= 2 ? 'medium' : 'low' };
}

/** Share of a day's attempts that fall in each local hour, from history. Sums to 1, or all zeros without history. */
export function hourlyShape(attemptsByHour) {
  const total = attemptsByHour.reduce((s, x) => s + x, 0);
  return attemptsByHour.map((x) => (total ? x / total : 0));
}

/**
 * Will the lines and the rate limit hold? The number of lines busy at once for random arrivals is Poisson distributed with mean
 * (attempts per hour) times (seconds a line is held) divided by 3600, so the 95th percentile is the number of lines worth planning for.
 */
export function checkCapacity({ expectedAttempts, shape, lineSeconds, concurrencyLimit = null, ratePerMinuteLimit = null, tightAt = 0.8 }) {
  const peakShare = Math.max(...shape, 0); const peakHour = peakShare ? shape.indexOf(peakShare) : null;
  const perHour = expectedAttempts * peakShare;
  const load = (perHour * Math.max(lineSeconds, 1)) / 3600;
  const lines = poissonQuantile(load, 0.95);
  const perMinute = Math.ceil(perHour / 60);
  let status = 'ok'; const reasons = [];
  if (concurrencyLimit !== null && lines > concurrencyLimit) { status = 'over'; reasons.push(`About ${lines} lines may be busy at once at ${String(peakHour).padStart(2, '0')}:00 but the limit is ${concurrencyLimit}`); }
  else if (concurrencyLimit !== null && lines >= concurrencyLimit * tightAt) { status = 'tight'; reasons.push(`About ${lines} of ${concurrencyLimit} lines may be busy at once at ${String(peakHour).padStart(2, '0')}:00`); }
  if (ratePerMinuteLimit !== null && perMinute > ratePerMinuteLimit) { status = 'over'; reasons.push(`About ${perMinute} calls a minute at the peak but the limit is ${ratePerMinuteLimit}`); }
  return { peakHour, attemptsAtPeak: Math.round(perHour * 10) / 10, offeredLoad: Math.round(load * 100) / 100, linesNeeded: lines, perMinuteAtPeak: perMinute, status, reasons };
}
