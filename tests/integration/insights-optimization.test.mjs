import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { setupWorkflows } from '../helpers/workflow-fixtures.mjs';
import { DAY, HOUR, MIN, blank, get, seedBatch } from '../helpers/insight-fixtures.mjs';
import { localParts, startOfLocalDayMs } from '../../apps/api/src/common/time-zone.mjs';

const tzOf = (t, v) => t.services.businesses.get(v.businessId).timezone;
const at = (t, v, daysAgo, hour, minute = 5) => startOfLocalDayMs(t.clock.nowMs() - daysAgo * DAY, tzOf(t, v)) + hour * HOUR + minute * MIN;

test('best-time advice favours the hours that work, never suggests a quiet hour, and is advice only', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const specs = [];
    const add = (hour, perDay, answeredPerDay) => { for (let k = 1; k <= 14; k += 1) for (let i = 0; i < perDay; i += 1) specs.push({ createdMs: at(t, v, k, hour), outcome: i < answeredPerDay ? 'confirmed' : 'unreached', attempts: [{ startMs: at(t, v, k, hour, 5 + i), result: i < answeredPerDay ? 'answered' : 'no_answer' }] }); };
    add(10, 4, 3); add(11, 4, 3); for (let h = 12; h <= 20; h += 1) add(h, 3, 1);
    add(2, 5, 4); // a very good hour in the middle of the night: quiet hours forbid it
    await seedBatch(t, v, specs);
    const r = (await get(v, 'recommendations?environment=test&days=30')).json;
    assert.equal(r.appliedAutomatically, false);
    assert.equal(r.bestTime.enough, true);
    const top = r.bestTime.windows[0];
    assert.equal(top.startHour, 10); assert.equal(top.endHour, 11); assert.equal(top.label, '10:00 to 12:00'); assert.ok(top.upliftPoints > 20);
    for (const w of r.bestTime.windows) for (let h = w.startHour; h <= w.endHour; h += 1) assert.ok(r.guardrails.allowedHours.includes(h), `hour ${h} must be allowed`);
    assert.equal(r.guardrails.allowedHours.includes(2), false);
    assert.ok(r.bestTime.excluded.some((x) => x.hour === 2), 'the quiet hour is reported as left out');
    assert.equal(r.guardrails.quietHours, '23:00 to 07:00'); assert.match(r.guardrails.statement, /cannot suggest a call inside quiet hours/);
    assert.ok(r.items.some((i) => i.kind === 'best_time' && /10:00 to 12:00/.test(i.title)));
    assert.match(r.items.find((i) => i.kind === 'best_time').suggestion, /Quiet hours and working hours still apply/);
    // Nothing was changed anywhere.
    assert.equal(t.app.core.db.table('campaigns').find((c) => c.business_id === v.businessId).every((c) => c.max_attempts === 3), true);
    assert.equal((await v.owner.client.get(`/businesses/${v.businessId}/contact-policy`)).json.policy.saved, false);
    // A narrower working day removes more hours from the advice.
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { workingHoursEnabled: true, workingStart: '11:00', workingEnd: '18:00', workingDays: [0, 1, 2, 3, 4, 5, 6] });
    const narrow = (await get(v, 'recommendations?environment=test&days=30')).json;
    assert.deepEqual(narrow.guardrails.allowedHours, [11, 12, 13, 14, 15, 16, 17]);
    for (const w of narrow.bestTime.windows) assert.ok(w.startHour >= 11 && w.endHour <= 17);
    assert.equal((await get(v, `recommendations?environment=test&segmentId=${crypto.randomUUID()}`)).status, 404);
  } finally { await t.close(); }
});

test('the best-time view says it does not know yet when there is too little data', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await seedBatch(t, v, Array.from({ length: 12 }, (_, i) => ({ createdMs: at(t, v, 1, 10), outcome: 'confirmed', attempts: [{ startMs: at(t, v, 1, 10, i) }] })));
    const r = (await get(v, 'recommendations?environment=test')).json;
    assert.equal(r.bestTime.enough, false); assert.deepEqual(r.bestTime.windows, []); assert.match(r.bestTime.note, /Not enough attempts/);
    assert.equal(r.retryGap.recommendation, null);
    assert.equal(r.items.filter((i) => i.kind === 'best_time').length, 0);
  } finally { await t.close(); }
});

test('retry-gap advice compares the gaps that were used and never goes below the policy minimum gap', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { minGapMinutes: 180 })).status, 200);
    const specs = [];
    const retryCall = (gapMinutes, answered, i) => { const first = at(t, v, 1 + (i % 10), 10, i % 50); const second = first + 20_000 + gapMinutes * MIN; return { createdMs: first, outcome: answered ? 'confirmed' : 'unreached', attempts: [{ startMs: first, result: 'no_answer' }, { startMs: second, result: answered ? 'answered' : 'no_answer' }] }; };
    for (let i = 0; i < 40; i += 1) specs.push(retryCall(20, i < 8, i));
    for (let i = 0; i < 40; i += 1) specs.push(retryCall(150, i < 24, i));
    await seedBatch(t, v, specs);
    const r = (await get(v, 'recommendations?environment=test')).json;
    const g = r.retryGap.recommendation;
    assert.ok(g, JSON.stringify(r.retryGap.reason)); assert.equal(g.bucket, '2 to 4 hours'); assert.equal(g.gapMinutes, 180, 'raised to the minimum gap of the policy');
    assert.equal(g.evidence, 'strong'); assert.ok(g.upliftPoints > 10);
    assert.equal(r.retryGap.gapsSeen, 2);
    assert.ok(r.items.some((i) => i.kind === 'retry_gap' && /minimum gap of 180/.test(i.suggestion)));
    const view = (await get(v, 'retries?environment=test')).json;
    assert.equal(view.byAttempt.length, 2); assert.equal(view.byAttempt[1].attempts, 80); assert.equal(view.byAttempt[1].decided, 32);
    assert.ok(view.yield.rows[1].shareOfDecisions > 0.9, 'all decisions in this data were made on the retry');
  } finally { await t.close(); }
});

test('the volume forecast follows the weekday pattern, treats booked calls as a floor, and flags capacity and budget', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const tz = tzOf(t, v); const specs = [];
    for (let k = 1; k <= 35; k += 1) {
      const wd = localParts(at(t, v, k, 12), tz).weekday; const count = wd >= 1 && wd <= 5 ? 20 : 2;
      for (let i = 0; i < count; i += 1) specs.push({ createdMs: at(t, v, k, 12), attempts: [{ startMs: at(t, v, k, 12, i), costMinor: 10, ledger: true }] });
    }
    const ids = await seedBatch(t, v, specs);
    const f = (await get(v, 'forecast?environment=test')).json;
    assert.equal(f.days.length, 7); assert.equal(f.confidence, 'high');
    for (const d of f.days) assert.equal(d.expected, d.weekday >= 1 && d.weekday <= 5 ? 20 : 2, `${d.date} weekday ${d.weekday}`);
    assert.ok(f.days.every((d) => d.low <= d.expected && d.expected <= d.high));
    assert.equal(f.hourlyShare[12].share, 1); assert.equal(f.assumptions.costPerAttemptMinor, 10); assert.deepEqual(f.warnings, []);

    // Sixty calls are already booked for the third day: that is a floor and it can break the limits.
    const day = f.days[2];
    const when = startOfLocalDayMs(t.clock.nowMs() + 3 * DAY, tz) + 12 * HOUR;
    await t.app.core.db.transaction(async () => { for (let i = 0; i < 60; i += 1) t.app.core.db.table('call_jobs').insert(blank('call_jobs', { id: crypto.randomUUID(), business_id: v.businessId, call_id: ids[0], attempt_no: i + 1, run_at: new Date(when + i * 1000).toISOString(), status: 'scheduled', reason: 'test', created_at: new Date(t.clock.nowMs()).toISOString(), updated_at: new Date(t.clock.nowMs()).toISOString() })); });
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { maxConcurrentCalls: 1, dailyBudgetMinor: 100 })).status, 200);
    const g = (await get(v, 'forecast?environment=test')).json;
    const booked = g.days.find((d) => d.date === day.date);
    assert.equal(booked.scheduled, 60); assert.equal(booked.expected, 60); assert.ok(booked.low >= 60, 'booked calls are a floor');
    assert.equal(booked.capacity.status, 'over'); assert.equal(booked.capacity.peakHour, 12); assert.equal(booked.budgetStatus, 'over');
    const kinds = g.warnings.filter((w) => w.date === day.date).map((w) => w.kind).sort();
    assert.deepEqual(kinds, ['budget', 'capacity']); assert.ok(g.warnings.every((w) => w.severity === 'warning' || w.severity === 'info'));
    assert.equal(g.assumptions.concurrencyLimit, 1);
  } finally { await t.close(); }
});

test('a workspace with no history gets an honest empty forecast, not an error', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const f = await get(v, 'forecast?environment=test'); assert.equal(f.status, 200, f.text);
    assert.equal(f.json.confidence, 'low'); assert.ok(f.json.days.every((d) => d.expected === 0)); assert.deepEqual(f.json.warnings, []);
    const r = await get(v, 'recommendations?environment=test'); assert.equal(r.status, 200);
    const o = await get(v, 'overview?environment=test'); assert.equal(o.status, 200); assert.equal(o.json.funnel.totals.calls, 0);
    for (const p of ['funnel', 'products', 'contact-time', 'segments', 'retries', 'roi', 'agents']) assert.equal((await get(v, `${p}?environment=test`)).status, 200, p);
  } finally { await t.close(); }
});

test('two workflows are compared with a test of significance, not by eye', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const a = await w.create('order_confirmation', { name: 'Plain wording' }); const b = await w.create('order_confirmation', { name: 'Friendly wording' });
    assert.ok(a.workflow.campaignId && b.workflow.campaignId);
    const spec = (campaignId, confirmed) => Array.from({ length: 60 }, (_, i) => ({ createdMs: t.clock.nowMs() - 2 * HOUR, campaignId, purpose: 'workflow_call', outcome: i < confirmed ? 'confirmed' : 'cancellation_requested', attempts: [{ startMs: t.clock.nowMs() - 2 * HOUR, response: i < confirmed ? 'confirm' : 'cancel_request' }] }));
    await seedBatch(t, w, [...spec(a.workflow.campaignId, 30), ...spec(b.workflow.campaignId, 45)]);
    const q = `a=${a.id}&b=${b.id}&environment=test`;
    const r = await get(w, `workflow-comparison?${q}`); assert.equal(r.status, 200, r.text);
    const m = r.json.metrics.find((x) => x.label === 'Confirmed after an answer');
    assert.equal(m.significant, true); assert.equal(m.better, 'b'); assert.ok(m.pValue < 0.01); assert.equal(m.a.rate, 0.5); assert.equal(m.b.rate, 0.75);
    assert.match(r.json.verdict, /Friendly wording confirms more orders/); assert.match(r.json.caution, /not run side by side on randomly chosen customers/);
    assert.equal(r.json.metrics.find((x) => x.label === 'Runs completed').significant, false);
    assert.equal((await get(w, `workflow-comparison?a=${a.id}&b=${a.id}`)).status, 422);
    assert.equal((await get(w, `workflow-comparison?a=${a.id}&b=${crypto.randomUUID()}`)).status, 404);
  } finally { await t.close(); }
});

test('agent resolution counts calls closed as resolved per agent and calls still without an outcome', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const stamp = new Date(t.clock.nowMs() - HOUR).toISOString();
    const agentId = crypto.randomUUID();
    const calls = await seedBatch(t, v, Array.from({ length: 5 }, () => ({ createdMs: t.clock.nowMs() - 2 * HOUR, outcome: 'agent_transferred', attempts: [{ startMs: t.clock.nowMs() - 2 * HOUR, response: 'agent' }] })));
    await t.app.core.db.transaction(async () => {
      t.app.core.db.table('agents').insert(blank('agents', { id: agentId, business_id: v.businessId, name: 'Nasrin', phone: '+8801700000009', status: 'active', accepts_transfers: true, schedule: {}, created_at: stamp, updated_at: stamp }));
      calls.forEach((callId, i) => {
        t.app.core.db.table('agent_transfers').insert(blank('agent_transfers', { id: crypto.randomUUID(), business_id: v.businessId, environment: 'test', call_id: callId, agent_id: agentId, target_kind: 'agent', position: 1, status: i === 4 ? 'no_answer' : 'completed', offered_at: stamp, duration_seconds: 60, created_at: stamp, updated_at: stamp }));
        if (i < 2) t.app.core.db.table('call_dispositions').insert(blank('call_dispositions', { id: crypto.randomUUID(), business_id: v.businessId, call_id: callId, agent_id: agentId, code: 'resolved', category: i === 0 ? 'resolved' : 'follow_up', created_at: stamp, updated_at: stamp }));
      });
    });
    const r = (await get(v, 'agents?environment=test')).json;
    const n = r.agents.find((a) => a.name === 'Nasrin');
    assert.equal(n.offered, 5); assert.equal(n.connected, 4); assert.equal(n.missed, 1); assert.equal(n.closed, 2); assert.equal(n.noOutcome, 2);
    assert.equal(n.resolvedShare.rate, 0.5); assert.equal(n.followUpShare, 0.5); assert.equal(n.averageTalkSeconds, 60);
    assert.equal(r.totals.noOutcome, 2);
  } finally { await t.close(); }
});
