import test from 'node:test';
import assert from 'node:assert/strict';
import { analyticsKit as K } from '../../apps/api/src/common/platform.mjs';

test('wilson interval stays inside 0..1 and widens for small samples', () => {
  const small = K.wilson(3, 5); const large = K.wilson(300, 500);
  assert.ok(small.low >= 0 && small.high <= 1);
  assert.ok(small.high - small.low > large.high - large.low);
  assert.deepEqual(K.wilson(0, 0), { n: 0, successes: 0, rate: null, low: null, high: null });
  const edge = K.wilson(50, 50); assert.equal(edge.high, 1); assert.ok(edge.low > 0.9 && edge.low < 1);
});

test('the normal functions agree with known values', () => {
  assert.ok(Math.abs(K.normalCdf(1.96) - 0.975) < 1e-4);
  assert.ok(Math.abs(K.normalQuantile(0.975) - 1.95996) < 1e-3);
  assert.equal(K.poissonQuantile(5, 0.95), 9);
  assert.equal(K.poissonQuantile(0), 0);
});

test('two-proportion test: a clear difference is significant, a tiny one is not, and empty groups never are', () => {
  const clear = K.twoProportionTest(40, 100, 60, 100);
  assert.equal(clear.significant, true); assert.ok(clear.pValue < 0.01); assert.ok(clear.ciLow > 0);
  const tiny = K.twoProportionTest(50, 100, 52, 100);
  assert.equal(tiny.significant, false); assert.ok(tiny.pValue > 0.5);
  assert.equal(K.twoProportionTest(0, 0, 5, 10).significant, false);
  const same = K.twoProportionTest(10, 10, 10, 10); assert.equal(same.significant, false);
});

test('sample size per arm matches the textbook value and refuses a zero change', () => {
  const n = K.sampleSizePerArm(0.5, 0.1); assert.ok(n >= 380 && n <= 395);
  assert.equal(K.sampleSizePerArm(0.5, 0), null);
});

test('best windows never include an hour the policy forbids, however good its numbers are', () => {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, attempts: 60, answered: 30, confirmed: 20 }));
  buckets[3] = { hour: 3, attempts: 200, answered: 190, confirmed: 150 }; // a perfect hour in the middle of the night
  buckets[10] = { hour: 10, attempts: 100, answered: 70, confirmed: 50 };
  buckets[11] = { hour: 11, attempts: 100, answered: 68, confirmed: 48 };
  const allowed = Array.from({ length: 24 }, (_, h) => h).filter((h) => h >= 7 && h < 23);
  const r = K.bestWindows({ buckets, allowedHours: allowed, minSample: 30 });
  assert.ok(r.windows.length >= 1);
  for (const w of r.windows) for (let h = w.startHour; h <= w.endHour; h += 1) assert.ok(allowed.includes(h), `hour ${h} is outside the policy`);
  assert.equal(r.windows[0].startHour, 10); assert.equal(r.windows[0].endHour, 11);
  assert.ok(r.excluded.some((x) => x.hour === 3));
  assert.ok(r.windows[0].upliftPoints > 10);
});

test('best windows say there is not enough data instead of guessing', () => {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, attempts: hour === 9 ? 40 : 2, answered: hour === 9 ? 30 : 1, confirmed: 0 }));
  const r = K.bestWindows({ buckets, allowedHours: [9, 10, 11], minSample: 30 });
  assert.equal(r.enough, false); assert.equal(r.windows.length, 0);
});

test('retry gap advice needs different gaps to compare and never goes below the minimum gap', () => {
  const same = Array.from({ length: 50 }, () => ({ gapMinutes: 45, answered: true, decided: true }));
  const none = K.retryGapAdvice({ rows: same, minGapMinutes: 10 });
  assert.equal(none.recommendation, null); assert.match(none.reason, /same gap|nothing to compare/);
  const rows = [
    ...Array.from({ length: 40 }, (_, i) => ({ gapMinutes: 20, answered: i < 8, decided: i < 6 })),
    ...Array.from({ length: 40 }, (_, i) => ({ gapMinutes: 150, answered: i < 24, decided: i < 20 })),
  ];
  const r = K.retryGapAdvice({ rows, minGapMinutes: 30 });
  assert.equal(r.recommendation.bucket, '2 to 4 hours'); assert.ok(r.recommendation.gapMinutes >= 120);
  assert.equal(r.recommendation.evidence, 'strong');
  const floor = K.retryGapAdvice({ rows, minGapMinutes: 200 });
  assert.ok(floor.recommendation === null || floor.recommendation.gapMinutes >= 200);
});

test('attempt yield stops at the attempt that adds too little', () => {
  const r = K.attemptYield({ byAttempt: [{ attemptNo: 1, attempts: 100, decided: 60, costMinor: 600 }, { attemptNo: 2, attempts: 40, decided: 25, costMinor: 300 }, { attemptNo: 3, attempts: 15, decided: 14, costMinor: 150 }, { attemptNo: 4, attempts: 1, decided: 1, costMinor: 10 }] });
  assert.equal(r.suggestedMaxAttempts, 3); assert.match(r.reason, /Attempt 4/);
  assert.equal(K.attemptYield({ byAttempt: [{ attemptNo: 1, attempts: 5, decided: 3, costMinor: 30 }] }).suggestedMaxAttempts, null);
});

test('rate anomaly: a real jump is flagged, normal noise and thin data are not, and the good direction is ignored', () => {
  const baseline = Array.from({ length: 14 }, () => ({ successes: 10, n: 100 }));
  const jump = K.detectRate({ current: { successes: 45, n: 100 }, baseline, direction: 'up_is_bad' });
  assert.equal(jump.flagged, true); assert.equal(jump.severity, 'critical');
  const noise = K.detectRate({ current: { successes: 14, n: 100 }, baseline, direction: 'up_is_bad' });
  assert.equal(noise.flagged, false);
  const thin = K.detectRate({ current: { successes: 5, n: 8 }, baseline, direction: 'up_is_bad' });
  assert.equal(thin.flagged, false); assert.equal(thin.reason, 'too_few_calls');
  const noHistory = K.detectRate({ current: { successes: 45, n: 100 }, baseline: baseline.slice(0, 2), direction: 'up_is_bad' });
  assert.equal(noHistory.flagged, false); assert.equal(noHistory.reason, 'too_little_history');
  const better = K.detectRate({ current: { successes: 0, n: 100 }, baseline: baseline.map(() => ({ successes: 40, n: 100 })), direction: 'up_is_bad' });
  assert.equal(better.flagged, false, 'a failure rate that falls is good news');
  const drop = K.detectRate({ current: { successes: 10, n: 100 }, baseline: baseline.map(() => ({ successes: 60, n: 100 })), direction: 'down_is_bad' });
  assert.equal(drop.flagged, true);
});

test('value anomaly uses a robust spread, so one earlier spike does not hide the next one', () => {
  const baseline = [100, 102, 98, 101, 99, 103, 97, 100, 400, 101];
  const r = K.detectValue({ value: 250, baseline, direction: 'up_is_bad' });
  assert.equal(r.flagged, true);
  assert.equal(K.detectValue({ value: 104, baseline, direction: 'up_is_bad' }).flagged, false);
  assert.equal(K.detectValue({ value: 250, baseline: baseline.slice(0, 3), direction: 'up_is_bad' }).reason, 'too_little_history');
  assert.equal(K.detectValue({ value: null, baseline, direction: 'up_is_bad' }).reason, 'no_value');
  const low = K.detectValue({ value: 20, baseline, direction: 'both' }); assert.equal(low.flagged, true);
});

test('sensitivity moves the threshold in the expected direction', () => {
  const baseline = Array.from({ length: 14 }, () => ({ successes: 10, n: 100 }));
  const current = { successes: 24, n: 100 };
  const high = K.detectRate({ current, baseline, sensitivity: 'high' }); const low = K.detectRate({ current, baseline, sensitivity: 'low' });
  assert.equal(high.flagged, true); assert.ok(high.z === low.z);
  assert.ok(K.SENSITIVITY.high.warn < K.SENSITIVITY.normal.warn && K.SENSITIVITY.normal.warn < K.SENSITIVITY.low.warn);
});

test('volume forecast follows the weekday pattern, treats booked calls as a floor and widens with little history', () => {
  const daily = []; // eight weeks, weekdays 1..5 busy (100), weekend quiet (10)
  for (let i = 0; i < 56; i += 1) { const weekday = i % 7; daily.push({ date: `d${i}`, weekday, count: weekday >= 1 && weekday <= 5 ? 100 : 10 }); }
  const future = [{ date: 'mon', weekday: 1 }, { date: 'sun', weekday: 0 }];
  const f = K.forecastVolume({ daily, future, scheduled: { sun: 40 } });
  assert.equal(f.days[0].expected, 100); assert.equal(f.days[1].expected, 40, 'booked work is a floor');
  assert.ok(f.days[1].low >= 40); assert.equal(f.confidence, 'high');
  const short = K.forecastVolume({ daily: daily.slice(0, 5), future, scheduled: {} });
  assert.equal(short.confidence, 'low');
});

test('capacity check: the number of busy lines follows the offered load and flags limits', () => {
  const shape = Array.from({ length: 24 }, (_, h) => (h >= 10 && h < 14 ? 0.25 : 0));
  const ok = K.checkCapacity({ expectedAttempts: 100, shape, lineSeconds: 40, concurrencyLimit: 20 });
  assert.equal(ok.status, 'ok'); assert.equal(ok.peakHour, 10);
  const over = K.checkCapacity({ expectedAttempts: 2000, shape, lineSeconds: 60, concurrencyLimit: 5 });
  assert.equal(over.status, 'over'); assert.ok(over.reasons[0].includes('limit is 5'));
  const rate = K.checkCapacity({ expectedAttempts: 2000, shape, lineSeconds: 5, concurrencyLimit: 500, ratePerMinuteLimit: 3 });
  assert.equal(rate.status, 'over');
  const none = K.checkCapacity({ expectedAttempts: 0, shape: Array(24).fill(0), lineSeconds: 40, concurrencyLimit: 5 });
  assert.equal(none.status, 'ok'); assert.equal(none.linesNeeded, 0);
});
