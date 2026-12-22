import { confidenceLabel, twoProportionTest, wilson } from './stats.mjs';

// Advice on when to call and how to retry (plan 13.3). Everything here is advice for a person; nothing is applied by itself,
// and nothing here can widen the hours a customer may be called: hours the policy forbids are removed before any ranking.

const pad = (h) => String(h).padStart(2, '0');
export const hourLabel = (h) => `${pad(h)}:00`;

/**
 * Best times to reach customers.
 * `buckets`: one row per local hour of the day, { hour, attempts, answered, confirmed }.
 * `allowedHours`: hours the contact policy allows (quiet hours and working hours already applied). An hour outside it is never recommended,
 * whatever the numbers say. `minSample`: attempts an hour needs before it is judged at all.
 */
export function bestWindows({ buckets, allowedHours, minSample = 30, maxWindows = 3 }) {
  const allowed = new Set(allowedHours);
  // The average to beat is the average over the hours that may be used. Old attempts made in hours the policy now forbids say nothing about what is possible today.
  const total = buckets.filter((b) => allowed.has(b.hour)).reduce((s, b) => ({ attempts: s.attempts + b.attempts, answered: s.answered + b.answered, confirmed: s.confirmed + b.confirmed }), { attempts: 0, answered: 0, confirmed: 0 });
  const overall = wilson(total.answered, total.attempts);
  const hours = buckets.map((b) => {
    const w = wilson(b.answered, b.attempts);
    const decided = wilson(b.confirmed, b.answered);
    const isAllowed = allowed.has(b.hour);
    const enough = b.attempts >= minSample;
    return {
      hour: b.hour, label: hourLabel(b.hour), attempts: b.attempts, answered: b.answered, confirmed: b.confirmed, answerRate: w.rate, answerLow: w.low, answerHigh: w.high,
      confirmationRate: decided.rate, allowed: isAllowed, enough, confidence: confidenceLabel(b.attempts, { medium: minSample, high: minSample * 3 }),
      better: Boolean(isAllowed && enough && overall.rate !== null && w.rate !== null && w.rate > overall.rate),
      clearlyBetter: Boolean(isAllowed && enough && overall.rate !== null && w.low !== null && w.low > overall.rate),
    };
  });
  const excluded = hours.filter((h) => !h.allowed && h.attempts > 0).map((h) => ({ hour: h.hour, label: h.label, reason: 'outside the hours the contact policy allows' }));

  // Runs of consecutive hours that are allowed, judged, and at least as good as the average.
  const runs = []; let run = null;
  for (const h of hours) {
    if (h.better) { if (run && run.endHour === h.hour - 1) { run.endHour = h.hour; run.items.push(h); } else { run = { startHour: h.hour, endHour: h.hour, items: [h] }; runs.push(run); } }
  }
  const windows = runs.map((r) => {
    const attempts = r.items.reduce((s, x) => s + x.attempts, 0); const answered = r.items.reduce((s, x) => s + x.answered, 0);
    const w = wilson(answered, attempts); const rest = twoProportionTest(total.answered - answered, total.attempts - attempts, answered, attempts);
    return {
      startHour: r.startHour, endHour: r.endHour, label: `${hourLabel(r.startHour)} to ${hourLabel((r.endHour + 1) % 24)}`, attempts, answered, answerRate: w.rate, answerLow: w.low,
      upliftPoints: overall.rate === null ? null : Math.round((w.rate - overall.rate) * 1000) / 10, pValue: rest.pValue, evidence: rest.significant ? 'strong' : 'weak', confidence: confidenceLabel(attempts, { medium: minSample, high: minSample * 3 }),
    };
  }).sort((a, b) => b.answerLow - a.answerLow).slice(0, maxWindows);

  const judged = hours.filter((h) => h.allowed && h.enough).length;
  const enough = judged >= 3 && total.attempts >= minSample * 3;
  return {
    overall, hours, windows: enough ? windows : [], excluded, judgedHours: judged,
    enough,
    note: judged < 3 ? 'Not enough attempts in enough different hours to compare them yet.' : windows.length === 0 ? 'No allowed hour is clearly better than the average. Keep the current times.' : 'Advice only: it is based on past attempts, and hours outside the contact policy are never suggested.',
  };
}

export const DEFAULT_GAP_BUCKETS = Object.freeze([
  { minMinutes: 0, maxMinutes: 30, label: 'Under 30 minutes' }, { minMinutes: 30, maxMinutes: 60, label: '30 to 60 minutes' }, { minMinutes: 60, maxMinutes: 120, label: '1 to 2 hours' },
  { minMinutes: 120, maxMinutes: 240, label: '2 to 4 hours' }, { minMinutes: 240, maxMinutes: 480, label: '4 to 8 hours' }, { minMinutes: 480, maxMinutes: 1440, label: '8 to 24 hours' }, { minMinutes: 1440, maxMinutes: Infinity, label: 'More than a day' },
]);

/**
 * Retry timing. `rows`: one per retry attempt, { gapMinutes (since the previous attempt ended), answered, decided }.
 * Only gaps that the current settings actually produced can be compared, so the advice says how many different gaps it saw.
 * A suggestion is never shorter than `minGapMinutes` (the contact policy).
 */
export function retryGapAdvice({ rows, minGapMinutes = 0, minSample = 20, buckets = DEFAULT_GAP_BUCKETS }) {
  const table = buckets.map((b) => {
    const inside = rows.filter((r) => r.gapMinutes >= b.minMinutes && r.gapMinutes < b.maxMinutes);
    const answered = inside.filter((r) => r.answered).length; const decided = inside.filter((r) => r.decided).length;
    const w = wilson(answered, inside.length);
    return { ...b, maxMinutes: Number.isFinite(b.maxMinutes) ? b.maxMinutes : null, attempts: inside.length, answered, decided, answerRate: w.rate, answerLow: w.low, decisionRate: wilson(decided, inside.length).rate, enough: inside.length >= minSample, allowed: (b.maxMinutes ?? Infinity) > minGapMinutes };
  });
  const used = table.filter((b) => b.attempts > 0).length;
  // Every gap with enough retries is used for the comparison; only gaps the contact policy allows can be suggested.
  const comparable = table.filter((b) => b.enough);
  if (rows.length === 0) return { buckets: table, gapsSeen: 0, recommendation: null, reason: 'No retry attempts yet.' };
  if (comparable.length < 2) return { buckets: table, gapsSeen: used, recommendation: null, reason: used < 2 ? 'Every retry so far used about the same gap, so there is nothing to compare. Change the retry gaps for a while to learn more.' : 'Not enough retries in at least two different gaps yet.' };
  const eligible = comparable.filter((b) => b.allowed);
  if (eligible.length === 0) return { buckets: table, gapsSeen: used, recommendation: null, reason: 'Every gap with enough data is shorter than the minimum gap of the contact policy.' };
  const best = [...eligible].sort((a, b) => b.answerLow - a.answerLow)[0];
  const totalAttempts = table.reduce((s, b) => s + b.attempts, 0); const totalAnswered = table.reduce((s, b) => s + b.answered, 0);
  const test = twoProportionTest(totalAnswered - best.answered, totalAttempts - best.attempts, best.answered, best.attempts);
  const overallRate = totalAttempts ? Math.round((totalAnswered / totalAttempts) * 10000) / 10000 : null;
  const gapMinutes = Math.max(best.minMinutes, minGapMinutes);
  return {
    buckets: table, gapsSeen: used,
    recommendation: {
      gapMinutes, bucket: best.label, attempts: best.attempts, answerRate: best.answerRate, answerLow: best.answerLow, overallRate,
      upliftPoints: overallRate === null ? null : Math.round((best.answerRate - overallRate) * 1000) / 10, pValue: test.pValue, evidence: test.significant && test.difference > 0 ? 'strong' : 'weak', confidence: confidenceLabel(best.attempts, { medium: minSample, high: minSample * 3 }),
    },
    reason: null,
  };
}

/**
 * Do more attempts still pay off? `byAttempt`: { attemptNo, attempts, decided (new decisions made on this attempt), costMinor }.
 * Suggests the last attempt worth making: the one after which an extra attempt adds under `minShare` of all decisions, or costs more than
 * `costMultiple` times what a decision cost on the first attempt.
 */
export function attemptYield({ byAttempt, minShare = 0.03, costMultiple = 4 }) {
  const sorted = [...byAttempt].sort((a, b) => a.attemptNo - b.attemptNo);
  const totalDecided = sorted.reduce((s, r) => s + r.decided, 0);
  let cumulative = 0;
  const rows = sorted.map((r) => {
    cumulative += r.decided;
    return { attemptNo: r.attemptNo, attempts: r.attempts, newDecisions: r.decided, shareOfDecisions: totalDecided ? Math.round((r.decided / totalDecided) * 1000) / 1000 : null, cumulativeShare: totalDecided ? Math.round((cumulative / totalDecided) * 1000) / 1000 : null, costMinor: r.costMinor, costPerDecisionMinor: r.decided ? Math.round(r.costMinor / r.decided) : null };
  });
  if (!totalDecided || rows.length < 2) return { rows, suggestedMaxAttempts: null, reason: rows.length < 2 ? 'Only one attempt number has data.' : 'No decisions yet.' };
  const first = rows[0].costPerDecisionMinor;
  let suggested = null; let reason = 'Every attempt number still adds a meaningful share of decisions.';
  for (const r of rows.slice(1)) {
    const thin = (r.shareOfDecisions ?? 0) < minShare; const costly = first && r.costPerDecisionMinor !== null && r.costPerDecisionMinor > first * costMultiple;
    if (thin || costly) { suggested = r.attemptNo - 1; reason = thin ? `Attempt ${r.attemptNo} adds under ${Math.round(minShare * 100)} percent of all decisions.` : `A decision made on attempt ${r.attemptNo} costs more than ${costMultiple} times one made on the first attempt.`; break; }
  }
  return { rows, suggestedMaxAttempts: suggested, reason };
}
