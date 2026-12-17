import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

/** A valid Bangladesh mobile number whose last digit picks the sandbox scenario. */
const P = (n, last) => `+880172${String(n).padStart(6, '0')}${last}`;
const costs = async (v, query = '') => (await v.owner.client.get(`/businesses/${v.businessId}/usage/costs?environment=test${query}`)).json;
const ops = async (v, query = '') => (await v.owner.client.get(`/businesses/${v.businessId}/reports/operations?environment=test${query}`)).json;

async function withRates(v) {
  const r = await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { ratePerMinuteMinor: 120, attemptFeeMinor: 5, billingIncrementSeconds: 1 });
  assert.equal(r.status, 200, r.text);
}

test('the cost dashboard agrees with the usage ledger and breaks the money down by provider, campaign, hour and call', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await withRates(v);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { dailyBudgetMinor: 100_000 });
    await v.place(1, { customer: { name: 'A', phone: P(1, 1), language: 'bn' } });
    await v.place(1, { customer: { name: 'B', phone: P(2, 1), language: 'bn' } });
    await v.place(3, { customer: { name: 'C', phone: P(3, 3), language: 'bn' } });
    await v.advance(61);
    const report = await costs(v);
    const usage = (await v.owner.client.get(`/businesses/${v.businessId}/usage?environment=test&days=14`)).json;
    assert.ok(report.totals.costMinor > 0, 'with rates set, calls cost something');
    assert.equal(report.totals.costMinor, usage.totals.costMinor, 'the dashboard and the Usage page show the same total');
    assert.equal(report.totals.attempts, 3);
    assert.equal(report.byProvider.length, 1); assert.equal(report.byProvider[0].costMinor, report.totals.costMinor); assert.equal(report.byProvider[0].attempts, 3);
    assert.equal(report.byCampaign.reduce((s, c) => s + c.costMinor, 0), report.totals.costMinor);
    assert.equal(report.byDay.reduce((s, d) => s + d.costMinor, 0), report.totals.costMinor); assert.equal(report.byDay.length, 14);
    assert.equal(report.todayByHour.reduce((s, h) => s + h.costMinor, 0), report.totals.costMinor, 'everything happened today');
    assert.equal(report.todayByHour.length, 24);
    assert.equal(report.topCalls.length, 3); assert.ok(report.topCalls[0].costMinor >= report.topCalls[2].costMinor);
    assert.equal(report.totals.costPerConfirmedOrderMinor > 0, true); assert.ok(report.totals.costPerAttemptMinor > 0); assert.ok(report.totals.costPerConnectedMinuteMinor > 0);
    assert.equal(report.budget.dailyBudgetMinor, 100_000); assert.equal(report.budget.spentTodayMinor, report.totals.costMinor); assert.equal(report.budget.remainingMinor, 100_000 - report.totals.costMinor);
    assert.ok(report.budget.monthToDateMinor >= report.totals.costMinor);
    assert.match(report.note, /estimates/);
  } finally { await t.close(); }
});

test('the cost dashboard shows the spending incidents next to the numbers', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await withRates(v);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { dailyBudgetMinor: 1 });
    await v.place(1); await v.advance(61);
    await t.services.alerts.evaluate(v.businessId);
    const report = await costs(v);
    assert.ok(report.spendIncidents.some((i) => i.ruleId === 'budget_threshold' && i.severity === 'critical'));
  } finally { await t.close(); }
});

test('the operations report shows the best hours, attempt numbers, campaigns, time to decision and agent transfers', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.post(`/businesses/${v.businessId}/agents`, { name: 'Nusrat', phone: '+8801710000001' });
    const agent = (await v.owner.client.get(`/businesses/${v.businessId}/agents`)).json.items[0];
    await v.owner.client.post(`/businesses/${v.businessId}/agents/${agent.id}/presence`, { action: 'online' });
    await v.place(1, { customer: { name: 'A', phone: P(1, 1), language: 'bn' } });
    await v.place(2, { customer: { name: 'B', phone: P(2, 2), language: 'bn' } });
    await v.place(3, { customer: { name: 'C', phone: P(3, 3), language: 'bn' } });
    await v.place(4, { customer: { name: 'D', phone: P(4, 4), language: 'bn' } }); // no answer: retried
    await v.advance(61); await v.advance(40);
    const r = await ops(v);
    assert.equal(r.byHour.length, 24); assert.equal(r.byWeekday.length, 7);
    assert.equal(r.byHour.reduce((s, h) => s + h.attempts, 0), r.byAttemptNo.reduce((s, a) => s + a.attempts, 0), 'the hour split and the attempt split cover the same attempts');
    const busy = r.byHour.find((h) => h.attempts > 0);
    assert.ok(busy.answerRate >= 0 && busy.answerRate <= 1);
    assert.equal(r.byAttemptNo[0].attemptNo, 1); assert.ok(r.byAttemptNo[0].attempts >= 4);
    assert.equal(r.byCampaign.length, 1); assert.equal(r.byCampaign[0].confirmed, 1); assert.equal(r.byCampaign[0].cancellationRequested, 1); assert.equal(r.byCampaign[0].agentTransferred, 1);
    assert.equal(r.workflow.decided, 3); assert.ok(r.workflow.averageAttemptsPerOrder >= 1); assert.ok(r.workflow.medianMinutesToDecision >= 0);
    assert.equal(r.transfers.totals.offered, 1); assert.equal(r.transfers.totals.connected, 1); assert.equal(r.transfers.byAgent[0].name, 'Nusrat'); assert.equal(r.transfers.byAgent[0].offered, 1);
  } finally { await t.close(); }
});

test('cost and operations reports follow the permissions: finance sees costs, analysts see operations, agents see neither', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const make = async (email, role) => { const c = t.client(); await c.register(email, email.split('@')[0]); await v.owner.client.post(`/businesses/${v.businessId}/members`, { email, role }); await c.refresh(); await c.post('/session/switch-business', { businessId: v.businessId }); return c; };
    const analyst = await make('analyst@example.com', 'analyst'); const agent = await make('agent@example.com', 'agent');
    assert.equal((await analyst.get(`/businesses/${v.businessId}/reports/operations?environment=test`)).status, 200);
    assert.equal((await analyst.get(`/businesses/${v.businessId}/usage/costs?environment=test`)).status, 403, 'costs are billing data');
    assert.equal((await agent.get(`/businesses/${v.businessId}/reports/operations?environment=test`)).status, 403);
    assert.equal((await agent.get(`/businesses/${v.businessId}/usage/costs?environment=test`)).status, 403);
  } finally { await t.close(); }
});
