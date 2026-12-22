import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { DAY, HOUR, MIN, get, seedCall, seedCustomer, seedMany } from '../helpers/insight-fixtures.mjs';

/** A valid Bangladesh mobile number whose last digit picks the sandbox scenario. */
const P = (n, last) => `+880172${String(n).padStart(6, '0')}${last}`;
const shirt = { name: 'Blue Shirt', sku: 'SH-BLUE', quantity: 1 };
const shoes = { name: 'Red Shoes', sku: 'SO-RED', quantity: 1 };

async function placeMix(v) {
  const plan = [[1, shirt, 1000], [1, shirt, 1000], [1, shirt, 1000], [1, shirt, 1000], [1, shirt, 1000], [1, shirt, 1000], [3, shoes, 2000], [3, shoes, 2000], [2, shirt, 1000], [4, shoes, 2000], [1, shirt, 1000], [1, shirt, 1000]];
  let n = 0;
  for (const [digit, item, amount] of plan) { n += 1; await v.place(digit, { customer: { name: `Customer ${n}`, phone: P(n, digit), language: 'bn' }, items: [item], total_amount: amount }); }
}

test('the funnel, products, groups, retries and return on calling agree with what the calls actually did', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const rates = await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { ratePerMinuteMinor: 120, attemptFeeMinor: 5, billingIncrementSeconds: 1 });
    assert.equal(rates.status, 200, rates.text);
    await placeMix(v);
    await v.advance(61); await v.drive(12); await v.advance(45); await v.advance(45); await v.advance(35); // 186 minutes after 16:00 local time: the third attempt of the unanswered call has run, quiet hours (23:00) have not started

    const funnel = await get(v, 'funnel?environment=test');
    assert.equal(funnel.status, 200, funnel.text);
    const stage = Object.fromEntries(funnel.json.stages.map((s) => [s.key, s.count]));
    assert.deepEqual(stage, { orders: 12, planned: 12, dialled: 12, answered: 11, keyed: 11, decided: 11, confirmed: 8 });
    assert.equal(funnel.json.branches.cancellationRequested, 2); assert.equal(funnel.json.branches.agent, 1); assert.equal(funnel.json.branches.unreached, 1);
    assert.equal(funnel.json.notCalled.total, 0);
    assert.equal(funnel.json.stages[3].shareOfPrevious, 0.917, 'answered share of dialled');
    assert.equal(funnel.json.totals.confirmationRate.n, 11); assert.equal(funnel.json.totals.confirmationRate.successes, 8);
    assert.ok(funnel.json.totals.confirmationRate.low < 0.727 && funnel.json.totals.confirmationRate.high > 0.727, 'the interval brackets the rate');

    const made = await v.owner.client.post(`/businesses/${v.businessId}/insights/product-groups`, { name: 'Shirts', rules: [{ field: 'sku', op: 'starts_with', value: 'sh-' }] });
    assert.equal(made.status, 201, made.text);
    const dup = await v.owner.client.post(`/businesses/${v.businessId}/insights/product-groups`, { name: 'shirts', rules: [{ field: 'name', op: 'contains', value: 'shirt' }] });
    assert.equal(dup.status, 409);
    const products = await get(v, 'products?environment=test');
    const shirts = products.json.groups.find((g) => g.name === 'Shirts');
    assert.equal(shirts.calls, 9); assert.equal(shirts.confirmed, 8); assert.equal(shirts.answered, 9);
    assert.equal(products.json.other.calls, 3, 'shoes match no group');
    assert.equal(products.json.products.find((p) => p.sku === 'SO-RED').cancellationRequested, 2);
    assert.match(products.json.note, /more than the number of calls/);

    const retries = await get(v, 'retries?environment=test');
    assert.equal(retries.json.byAttempt[0].attempts, 12); assert.equal(retries.json.byAttempt[0].decided, 11);
    assert.ok(retries.json.byAttempt.length >= 2, 'the unanswered call was retried');
    assert.ok(retries.json.byAttempt.slice(1).every((r) => r.decided === 0));

    const roi = await get(v, 'roi?environment=test');
    assert.equal(roi.json.reliable, true, JSON.stringify(roi.json.reasons));
    const confirmedValue = t.app.core.db.table('orders').find((o) => o.business_id === v.businessId && o.status === 'CONFIRMED').reduce((s, o) => s + Number(o.total_minor), 0);
    assert.equal(roi.json.totals.confirmedValueMinor, confirmedValue);
    const ledger = t.app.core.db.table('usage_records').find((r) => r.business_id === v.businessId).reduce((s, r) => s + r.cost_minor, 0);
    assert.equal(roi.json.totals.costMinor, ledger, 'the cost is exactly what the usage ledger holds');
    assert.ok(roi.json.totals.returnMultiple > 0); assert.match(roi.json.note, /not extra revenue/);

    const time = await get(v, 'contact-time?environment=test');
    const attemptTotal = t.app.core.db.table('call_attempts').find((a) => a.business_id === v.businessId && a.submit_state === 'accepted').length;
    assert.equal(time.json.hours.reduce((s, h) => s + h.attempts, 0), attemptTotal);
    assert.equal(time.json.allowedHours.includes(3), false, 'quiet hours are not allowed hours');

    const overview = await get(v, 'overview?environment=test');
    assert.equal(overview.status, 200); assert.equal(overview.json.funnel.totals.calls, 12); assert.equal(overview.json.anomalies.open, 0);
  } finally { await t.close(); }
});

test('return on calling refuses to print a number it cannot trust', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    for (let n = 1; n <= 3; n += 1) await v.place(1, { customer: { name: `C${n}`, phone: P(n, 1), language: 'bn' } });
    await v.advance(61);
    const few = (await get(v, 'roi?environment=test')).json;
    assert.equal(few.reliable, false); assert.match(few.reasons.join(' '), /at least 10/);
    assert.equal(few.totals.returnMultiple, null); assert.ok(few.rows.every((r) => r.returnMultiple === null));
    // Enough orders but no amounts: still not reliable.
    for (let n = 4; n <= 14; n += 1) await v.place(1, { customer: { name: `C${n}`, phone: P(n, 1), language: 'bn' }, total_amount: 0.01 });
    await v.advance(61);
    const priced = (await get(v, 'roi?environment=test')).json;
    assert.equal(priced.totals.returnMultiple === null, !priced.reliable);
  } finally { await t.close(); }
});

test('segment performance compares each saved segment with the whole and ignores erased customers', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const en = await seedCustomer(t, v, { language: 'en' }); const bn = await seedCustomer(t, v, { language: 'bn' });
    const erased = await seedCustomer(t, v, { language: 'en', phone: 'erased:abc' });
    const now = t.clock.nowMs();
    const call = (customerId, outcome, response) => seedCall(t, v, { createdMs: now - 2 * HOUR, customerId, outcome, attempts: [{ startMs: now - 2 * HOUR, response }] });
    for (let i = 0; i < 6; i += 1) await call(en, i < 5 ? 'confirmed' : 'cancellation_requested', i < 5 ? 'confirm' : 'cancel_request');
    for (let i = 0; i < 4; i += 1) await call(bn, i < 1 ? 'confirmed' : 'cancellation_requested', i < 1 ? 'confirm' : 'cancel_request');
    await call(erased, 'confirmed', 'confirm');
    const seg = await v.owner.client.post(`/businesses/${v.businessId}/workflow-segments`, { name: 'English speakers', rule: { field: 'customer.language', op: 'eq', value: 'en' } });
    assert.equal(seg.status, 201, seg.text);
    const r = (await get(v, 'segments?environment=test')).json;
    const en2 = r.segments.find((s) => s.name === 'English speakers');
    assert.equal(en2.calls, 6, 'the erased customer is not counted'); assert.equal(en2.confirmed, 5);
    assert.equal(r.overall.calls, 11); assert.ok(en2.confirmationRate.rate > r.overall.confirmationRate.rate);
    assert.match(r.note, /as the customers are today/);
  } finally { await t.close(); }
});

test('reading needs analytics.read, changing needs insights.manage, agent metrics need contact center access, and workspaces are isolated', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const analyst = t.client(); await analyst.register('analyst@example.com', 'analyst');
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/members`, { email: 'analyst@example.com', role: 'analyst' })).status, 201);
    await analyst.refresh(); await analyst.post('/session/switch-business', { businessId: v.businessId });
    const base = `/businesses/${v.businessId}/insights`;
    assert.equal((await analyst.get(`${base}/funnel?environment=test`)).status, 200);
    assert.equal((await analyst.get(`${base}/recommendations?environment=test`)).status, 200);
    assert.equal((await analyst.get(`${base}/agents?environment=test`)).status, 403, 'per-agent figures are contact center data');
    assert.equal((await analyst.post(`${base}/product-groups`, { name: 'X1', rules: [{ field: 'name', op: 'contains', value: 'x' }] })).status, 403);
    assert.equal((await analyst.put(`${base}/settings`, { sensitivity: 'high' })).status, 403);
    assert.equal((await analyst.post(`${base}/anomalies/scan`, {})).status, 403);

    // A second workspace sees nothing of the first one.
    const other = await startVoiceApp();
    try {
      const w = await setupVoice(other, {});
      await v.place(1); await v.advance(61);
      const mine = (await get(v, 'funnel?environment=test')).json;
      const theirs = (await get(w, 'funnel?environment=test')).json;
      assert.equal(mine.totals.calls, 1); assert.equal(theirs.totals.calls, 0);
    } finally { await other.close(); }
    const crossGroup = await v.owner.client.post(`${base}/product-groups`, { name: 'Mine', rules: [{ field: 'name', op: 'contains', value: 'x' }] });
    assert.equal(crossGroup.status, 201);
    const stranger = t.client(); await stranger.register('stranger@example.com', 'x');
    const peek = await stranger.get(`${base}/product-groups`);
    assert.ok([401, 403, 404].includes(peek.status), `a stranger got ${peek.status}`);
  } finally { await t.close(); }
});

test('the agent resolution report counts transfers taken and calls closed with an outcome code', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.place(2, { customer: { name: 'A', phone: P(1, 2), language: 'bn' } });
    await v.advance(61);
    const report = (await get(v, 'agents?environment=test')).json;
    assert.equal(report.totals.offered >= 1, true);
    assert.equal(report.totals.noOutcome, report.totals.connected, 'no outcome code was recorded yet');
    assert.match(report.note, /Quality review scores are kept/);
    for (const a of report.agents) assert.equal(Object.keys(a).some((k) => /score/i.test(k)), false, 'quality scores are not part of this report');
  } finally { await t.close(); }
});

test('timing and retry views leave out customers who asked for their own time window', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const own = await seedCustomer(t, v, { preferred_window_start: '18:00', preferred_window_end: '20:00' }); const plain = await seedCustomer(t, v);
    const at = t.clock.nowMs() - DAY;
    for (let i = 0; i < 5; i += 1) await seedCall(t, v, { createdMs: at, customerId: own, attempts: [{ startMs: at }] });
    for (let i = 0; i < 3; i += 1) await seedCall(t, v, { createdMs: at, customerId: plain, attempts: [{ startMs: at }] });
    const time = (await get(v, 'contact-time?environment=test')).json;
    assert.equal(time.hours.reduce((s, h) => s + h.attempts, 0), 3); assert.equal(time.excludedAttempts, 5); assert.match(time.note, /own preferred window/);
  } finally { await t.close(); }
});
