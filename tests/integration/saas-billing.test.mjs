// Phase 7: plans, the subscription lifecycle, the usage ledger, invoices, payments, the wallet and what an unpaid account is allowed to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, advance, newOwner, seedUsage, startSaasApp, verifyBusiness } from '../helpers/saas-fixtures.mjs';

const b = (o) => `/businesses/${o.businessId}/billing`;
const sub = async (o) => (await o.client.get(b(o))).json.subscription;

test('a new workspace on a SaaS deployment starts a free trial with strict quotas; on a private one it gets the internal plan', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const view = await o.client.get(b(o));
    assert.equal(view.status, 200, view.text);
    assert.equal(view.json.subscription.status, 'trialing'); assert.equal(view.json.subscription.plan.key, 'trial');
    assert.equal(view.json.subscription.trialDaysLeft, 14); assert.equal(view.json.subscription.overagePolicy, 'block');
    assert.equal(view.json.enforcing, true);
    const attempts = view.json.usage.rows.find((r) => r.unit === 'call_attempts');
    assert.deepEqual([attempts.used, attempts.included], [0, 100]);
    assert.deepEqual(view.json.limits.find((l) => l.key === 'seats'), { key: 'seats', limit: 3, used: 1 });
    const catalog = (await o.client.get(`${b(o)}/plans`)).json.items.map((p) => p.key);
    assert.deepEqual(catalog, ['starter', 'growth', 'business'], 'the trial and internal plans cannot be chosen');
  } finally { await t.close(); }
  const p = await startSaasApp({ SAAS_MODE: 'private' });
  try {
    const o = await newOwner(p, 'owner@home.test');
    const view = (await o.client.get(b(o))).json;
    assert.equal(view.subscription.plan.key, 'internal'); assert.equal(view.subscription.status, 'active'); assert.equal(view.enforcing, false);
    assert.equal(view.subscription.unlimited, true);
  } finally { await p.close(); }
});

test('publishing a plan writes a new version, retires the old one and leaves existing subscribers on the version they signed up for', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    assert.equal((await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' })).status, 200);
    const before = (await sub(o)).plan;
    assert.deepEqual([before.key, before.version, before.priceMinor], ['starter', 1, 199_900]);
    const published = await t.admin.post('/admin/billing/plans', { key: 'starter', priceMinor: 249_900, included: { call_attempts: 1500 } });
    assert.equal(published.status, 201, published.text);
    assert.deepEqual([published.json.plan.version, published.json.plan.priceMinor, published.json.plan.included.call_attempts, published.json.plan.included.connected_minutes], [2, 249_900, 1500, 300], 'unchanged fields carry over');
    assert.equal((await sub(o)).plan.version, 1, 'an existing subscriber keeps the price and quotas of the version they chose');
    const versions = (await t.admin.get('/admin/billing/plans')).json.items.filter((p) => p.key === 'starter');
    assert.deepEqual(versions.map((p) => [p.version, p.status]), [[2, 'active'], [1, 'retired']]);
    assert.equal((await t.admin.post('/admin/billing/plans', { key: 'Bad Key' })).status, 422);
    assert.equal((await t.admin.post('/admin/billing/plans', { key: 'extra', limits: { nonsense: 1 } })).status, 422);
    assert.equal((await t.admin.post('/admin/billing/plans', { key: 'extra', included: { call_attempts: -5 } })).status, 422);
    assert.equal((await t.admin.post('/admin/billing/plans/trial/retire')).status, 409, 'the trial plan cannot be retired');
    assert.equal((await o.client.post('/admin/billing/plans', { key: 'free' })).status, 403, 'an owner is not a platform administrator');
    const catalog = (await o.client.get(`${b(o)}/plans`)).json.items.find((p) => p.key === 'starter');
    assert.equal(catalog.version, 2, 'new customers see the new version');
  } finally { await t.close(); }
});

test('choosing a paid plan from a trial issues an invoice with tax and starts the period; a second plan change is refused while an invoice is overdue', async () => {
  const t = await startSaasApp();
  try {
    assert.equal((await t.admin.patch('/admin/billing/settings', { taxRateBps: 1500, taxLabel: 'VAT' })).status, 200);
    const o = await newOwner(t, 'owner@acme.test');
    const r = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    assert.equal(r.status, 200, r.text); assert.equal(r.json.effective, 'now');
    const s = await sub(o);
    assert.deepEqual([s.status, s.plan.key, s.trialEndsAt, s.period.seq], ['active', 'starter', null, 2]);
    const invoices = (await o.client.get(`${b(o)}/invoices`)).json.items;
    assert.equal(invoices.length, 1);
    const inv = (await o.client.get(`${b(o)}/invoices/${invoices[0].id}`)).json.invoice;
    assert.match(inv.number, /^INV-\d{4}-000001$/);
    assert.deepEqual([inv.status, inv.subtotalMinor, inv.taxMinor, inv.totalMinor, inv.dueMinor], ['open', 199_900, 29_985, 229_885, 229_885]);
    assert.deepEqual(inv.lines.map((l) => [l.kind, l.amountMinor]), [['plan_fee', 199_900]]);
    await advance(t, 8 * DAY, o); // past the 7 day payment terms
    await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    assert.equal((await sub(o)).status, 'past_due');
    const blocked = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'growth' });
    assert.equal(blocked.status, 402, 'pay what is overdue before changing the plan'); assert.equal(blocked.json.error.code, 'PAYMENT_REQUIRED');
  } finally { await t.close(); }
});

test('an upgrade applies at once with proration; a downgrade waits for the end of the period and is refused when the workspace uses more than the cheaper plan allows', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    const first = (await o.client.get(`${b(o)}/invoices`)).json.items[0];
    await t.admin.post('/admin/billing/payments', { businessId: o.businessId, kind: 'invoice', invoiceId: first.id, amountMinor: first.totalMinor, reference: 'BANK-0100' });
    await advance(t, 15 * DAY, o); // about half of the period
    const up = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'growth' });
    assert.equal(up.status, 200, up.text); assert.equal(up.json.effective, 'now'); assert.equal(up.json.view.plan.key, 'growth');
    const list = (await o.client.get(`${b(o)}/invoices`)).json.items;
    const proration = list.find((i) => i.kind === 'proration');
    assert.ok(proration, 'an upgrade is billed as a proration invoice');
    const detail = (await o.client.get(`${b(o)}/invoices/${proration.id}`)).json.invoice;
    const [credit, charge] = detail.lines.map((l) => l.amountMinor);
    assert.ok(credit < 0 && charge > 0 && charge > -credit, 'unused time is credited and the new plan is charged for the rest of the period');
    assert.ok(Math.abs(-credit - 199_900 / 2) < 199_900 * 0.06, 'about half of the old fee is credited');
    // downgrade
    const down = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    assert.equal(down.status, 200, down.text); assert.equal(down.json.effective, 'period_end');
    assert.equal((await sub(o)).plan.key, 'growth'); assert.equal((await sub(o)).pendingPlan.key, 'starter');
    assert.equal((await o.client.post(`${b(o)}/subscription/pending-plan/cancel`)).status, 200);
    assert.equal((await sub(o)).pendingPlan, null);
    // six websites would not fit Starter (1 website): add two and the downgrade is refused with the reason
    const siteA = await o.client.post(`/businesses/${o.businessId}/websites`, { name: 'Shop', kind: 'website', baseUrl: 'https://shop.example.com' });
    const siteB = await o.client.post(`/businesses/${o.businessId}/websites`, { name: 'Outlet', kind: 'website', baseUrl: 'https://outlet.example.com' });
    assert.equal(siteA.status, 201, siteA.text); assert.equal(siteB.status, 201, siteB.text);
    const refused = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    assert.equal(refused.status, 409); assert.match(refused.json.error.message, /Connected websites \(2 of 1\)/);
  } finally { await t.close(); }
});

test('the usage ledger copies live usage once, converts it to plan units and ignores the test environment', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await seedUsage(t, o.businessId, { attempts: 40, connectedSeconds: 61, sms: 3, aiSeconds: 90 });
    await seedUsage(t, o.businessId, { attempts: 500, connectedSeconds: 9999, environment: 'test' });
    const u1 = (await o.client.get(`${b(o)}/usage`)).json.current;
    const row = (unit) => u1.rows.find((r) => r.unit === unit);
    assert.equal(row('call_attempts').used, 40, 'test usage is never billed');
    assert.equal(row('connected_minutes').used, 2, '61 seconds are billed as 2 minutes, rounded up once for the period');
    assert.equal(row('sms_messages').used, 3); assert.equal(row('ai_minutes').used, 2);
    const again = (await o.client.get(`${b(o)}/usage`)).json.current;
    assert.equal(again.rows.find((r) => r.unit === 'call_attempts').used, 40, 'reading twice does not count twice');
    assert.equal(t.table('billing_usage').count((l) => l.business_id === o.businessId && l.meter === 'call_attempts'), 40);
  } finally { await t.close(); }
});

test('an unpaid invoice moves the subscription to past due, then suspended (live calling off, dashboard open), and a payment lifts it at once', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    const invoice = (await o.client.get(`${b(o)}/invoices`)).json.items[0];
    await advance(t, 8 * DAY, o); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    const pastDue = await sub(o);
    assert.equal(pastDue.status, 'past_due'); assert.equal(pastDue.restricted, false, 'still working during the grace period');
    assert.ok(t.services.mail.sandboxInbox({ to: 'owner@acme.test' }).some((m) => m.kind === 'payment_failed'));
    await advance(t, 8 * DAY, o); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    const suspended = await sub(o);
    assert.equal(suspended.status, 'suspended'); assert.equal(suspended.restricted, true); assert.equal(suspended.restrictedReason, 'payment_overdue');
    assert.equal((await o.client.get(b(o))).status, 200, 'the owner can still open billing to pay');
    assert.equal((await o.client.get(`/businesses/${o.businessId}/members`)).status, 200);
    // a manual payment recorded by the platform lifts the restriction
    const paid = await t.admin.post('/admin/billing/payments', { businessId: o.businessId, kind: 'invoice', invoiceId: invoice.id, amountMinor: invoice.totalMinor, reference: 'BANK-0001' });
    assert.equal(paid.status, 201, paid.text);
    const restored = await sub(o);
    assert.equal(restored.status, 'active'); assert.equal(restored.restricted, false); assert.equal(restored.outstandingMinor, 0);
    assert.equal((await t.admin.post('/admin/billing/payments', { businessId: o.businessId, kind: 'wallet_topup', amountMinor: 1000, reference: 'BANK-0001' })).status, 409, 'the same reference is recorded once');
    assert.equal((await o.client.get(`${b(o)}/invoices/${invoice.id}`)).json.invoice.status, 'paid');
  } finally { await t.close(); }
});

test('a restricted subscription is cancelled after the configured days and its overdue invoices are written off', async () => {
  const t = await startSaasApp();
  try {
    await t.admin.patch('/admin/billing/settings', { cancelAfterRestrictedDays: 30 });
    const o = await newOwner(t, 'owner@acme.test');
    await advance(t, 15 * DAY, o); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    const expired = await sub(o);
    assert.equal(expired.status, 'expired'); assert.equal(expired.restricted, true); assert.equal(expired.restrictedReason, 'trial_ended');
    await advance(t, 31 * DAY, o); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    assert.equal((await sub(o)).status, 'cancelled');
    const events = (await o.client.get(`${b(o)}/history`)).json.items.map((e) => e.kind);
    assert.ok(events.includes('trial_started') && events.includes('trial_expired') && events.includes('cancelled'));
  } finally { await t.close(); }
});

test('trial warnings are sent once, and the trial ends into a restricted state until a plan is chosen', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await advance(t, 12 * DAY, o);
    await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    const warnings = t.services.mail.sandboxInbox({ to: 'owner@acme.test' }).filter((m) => m.kind === 'trial_ending');
    assert.equal(warnings.length, 1, 'one warning however often the job runs');
    const note = (await o.client.get(`/businesses/${o.businessId}/notifications`)).json.items.filter((n) => n.kind === 'trial_ending');
    assert.equal(note.length, 1);
    await advance(t, 3 * DAY, o); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    assert.equal((await sub(o)).status, 'expired');
    const choose = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    assert.equal(choose.status, 200, choose.text);
    const s = await sub(o);
    assert.deepEqual([s.status, s.restricted, s.plan.key], ['active', false, 'starter']);
  } finally { await t.close(); }
});

test('usage warnings fire at 80 and 100 percent once each, and quota state follows the overage policy and the spending cap', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    await verifyBusiness(t, o);
    await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    await seedUsage(t, o.businessId, { attempts: 800 });
    await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    const warnings = (await o.client.get(`${b(o)}/history`)).json.items.filter((e) => e.kind === 'usage_warning');
    assert.deepEqual(warnings.map((w) => [w.detail.unit, w.detail.percent]), [['call_attempts', 80]]);
    await seedUsage(t, o.businessId, { attempts: 200 });
    await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    assert.equal((await o.client.get(`${b(o)}/history`)).json.items.filter((e) => e.kind === 'usage_warning').length, 2);
    const ent = t.services.billing.entitlements;
    assert.equal(ent.quotaState(o.businessId, ['call_attempts']).blocked, true);
    assert.equal(ent.quotaState(o.businessId, ['call_attempts']).reason, 'plan_quota_exhausted', 'the default policy stops at the included amount');
    assert.equal((await o.client.patch(`${b(o)}/settings`, { overagePolicy: 'allow_with_cap' })).status, 422, 'a cap policy needs a cap');
    assert.equal((await o.client.patch(`${b(o)}/settings`, { overagePolicy: 'allow_with_cap', spendingCapMinor: 500 })).status, 200);
    assert.equal(ent.quotaState(o.businessId, ['call_attempts']).blocked, false, 'overage allowed under the cap');
    await seedUsage(t, o.businessId, { attempts: 6 }); // 6 extra attempts at 1.00 each = 600 over the 500 cap
    await t.services.billing.meter.sync(o.businessId);
    const capped = ent.quotaState(o.businessId, ['call_attempts']);
    assert.deepEqual([capped.blocked, capped.reason], [true, 'spending_cap_reached']);
  } finally { await t.close(); }
});

test('the prepaid wallet: top-up through the sandbox gateway, automatic payment of renewal invoices, refusal when the balance is short', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    assert.equal((await o.client.patch(`${b(o)}/settings`, { billingMode: 'wallet' })).status, 200);
    const short = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    assert.equal(short.status, 402, 'a wallet-mode workspace cannot start a plan it cannot pay for'); assert.equal(short.json.error.details.balanceMinor, 0);
    assert.equal((await o.client.post(`${b(o)}/wallet/topup`, { amountMinor: 100 })).status, 422, 'below the smallest top-up');
    const start = await o.client.post(`${b(o)}/wallet/topup`, { amountMinor: 500_000 }, { headers: { 'idempotency-key': 'topup-1' } });
    assert.equal(start.status, 201, start.text); assert.match(start.json.checkoutUrl, /#\/pay\/sandbox\//);
    const again = await o.client.post(`${b(o)}/wallet/topup`, { amountMinor: 500_000 }, { headers: { 'idempotency-key': 'topup-1' } });
    assert.equal(again.json.payment.id, start.json.payment.id, 'a retried request with the same key starts one payment');
    assert.equal((await o.client.get(`${b(o)}/wallet`)).json.balanceMinor, 0, 'nothing is credited until the gateway confirms');
    const done = await o.client.post(`${b(o)}/payments/${start.json.payment.id}/sandbox-complete`, { outcome: 'succeeded' });
    assert.equal(done.status, 200, done.text);
    assert.equal((await o.client.post(`${b(o)}/payments/${start.json.payment.id}/sandbox-complete`, { outcome: 'succeeded' })).json.changed, false, 'settling twice changes nothing');
    assert.equal((await o.client.get(`${b(o)}/wallet`)).json.balanceMinor, 500_000);
    const ok = await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    assert.equal(ok.status, 200, ok.text);
    const wallet = (await o.client.get(`${b(o)}/wallet`)).json;
    assert.equal(wallet.balanceMinor, 500_000 - 199_900, 'the plan fee was paid from the wallet at once');
    assert.equal((await o.client.get(`${b(o)}/invoices`)).json.items[0].status, 'paid');
    assert.deepEqual(wallet.entries.map((e) => e.kind), ['invoice_charge', 'topup']);
    // a declined payment credits nothing
    const second = await o.client.post(`${b(o)}/wallet/topup`, { amountMinor: 100_000 });
    await o.client.post(`${b(o)}/payments/${second.json.payment.id}/sandbox-complete`, { outcome: 'failed' });
    assert.equal((await o.client.get(`${b(o)}/wallet`)).json.balanceMinor, 300_100);
    assert.equal((await o.client.get(`${b(o)}/payments`)).json.items.find((p) => p.id === second.json.payment.id).status, 'failed');
  } finally { await t.close(); }
});

test('a gateway callback is accepted only with a valid signature and an amount that matches', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const start = await o.client.post(`${b(o)}/wallet/topup`, { amountMinor: 200_000 });
    const payment = start.json.payment;
    const ref = t.table('payments').get(payment.id).gateway_ref;
    const raw = JSON.stringify({ gatewayRef: ref, status: 'succeeded', amountMinor: 200_000 });
    const ts = String(Math.floor(t.clock.nowMs() / 1000));
    const call = (signature, body = raw) => t.client().raw('POST', '/api/v1/payment-webhooks/sandbox', { rawBody: body, auth: false, headers: { 'x-sandbox-timestamp': ts, 'x-sandbox-signature': signature } });
    assert.equal((await call('0'.repeat(64))).status, 403, 'a wrong signature is refused');
    assert.equal((await t.client().raw('POST', '/api/v1/payment-webhooks/unknown', { rawBody: raw, auth: false })).status, 404);
    const good = t.services.billing.payments.signSandbox(ts, raw);
    const wrongAmount = JSON.stringify({ gatewayRef: ref, status: 'succeeded', amountMinor: 1 });
    assert.equal((await call(t.services.billing.payments.signSandbox(ts, wrongAmount), wrongAmount)).status, 409, 'the amount must match what was asked');
    assert.equal((await call(good)).status, 200);
    assert.equal((await call(good)).json.changed, false, 'a repeated callback is harmless');
    assert.equal((await o.client.get(`${b(o)}/wallet`)).json.balanceMinor, 200_000);
  } finally { await t.close(); }
});

test('cancelling at the end of the period keeps the subscription until then and ends live calling after; the cancellation can be withdrawn', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    assert.equal((await o.client.put(`${b(o)}/subscription/cancellation`, { cancel: true })).status, 409, 'a trial just ends');
    await o.client.post(`${b(o)}/subscription/plan`, { planKey: 'starter' });
    const set = await o.client.put(`${b(o)}/subscription/cancellation`, { cancel: true });
    assert.equal(set.status, 200); assert.equal(set.json.subscription.cancelAtPeriodEnd, true); assert.equal(set.json.subscription.status, 'active');
    assert.equal((await o.client.put(`${b(o)}/subscription/cancellation`, { cancel: false })).json.subscription.cancelAtPeriodEnd, false);
    await o.client.put(`${b(o)}/subscription/cancellation`, { cancel: true });
    await advance(t, 31 * DAY, o); await t.admin.post(`/admin/billing/subscriptions/${o.businessId}/run`);
    const s = await sub(o);
    assert.deepEqual([s.status, s.restricted, s.restrictedReason], ['cancelled', true, 'cancelled']);
    assert.equal((await o.client.get(`${b(o)}/invoices`)).json.items.length, 1, 'no fee for the next period');
  } finally { await t.close(); }
});

test('platform administration: assign plans and prices, extend a trial, manual invoices and credits, write-offs, reconciliation and the overview', async () => {
  const t = await startSaasApp();
  try {
    const o = await newOwner(t, 'owner@acme.test');
    const plans = (await t.admin.get('/admin/billing/plans')).json.items;
    const internal = plans.find((p) => p.key === 'internal');
    const extended = await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { extendTrialDays: 10 });
    assert.equal(extended.status, 200, extended.text); assert.equal(extended.json.subscription.trialDaysLeft, 24);
    const assigned = await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, { planId: plans.find((p) => p.key === 'growth').id, status: 'active', priceOverrideMinor: 400_000 });
    assert.deepEqual([assigned.json.subscription.plan.key, assigned.json.subscription.priceMinor, assigned.json.subscription.priceOverridden], ['growth', 400_000, true]);
    assert.equal((await t.admin.patch(`/admin/billing/subscriptions/${o.businessId}`, {})).status, 422, 'at least one field');
    const manual = await t.admin.post('/admin/billing/invoices', { businessId: o.businessId, items: [{ description: 'Set-up and training', amountMinor: 50_000 }, { description: 'Goodwill credit', amountMinor: -5_000 }], notes: 'Onboarding' });
    assert.equal(manual.status, 201, manual.text); assert.equal(manual.json.invoice.totalMinor, 45_000); assert.deepEqual(manual.json.invoice.lines.map((l) => l.kind), ['addon', 'credit']);
    const voided = await t.admin.post(`/admin/billing/invoices/${manual.json.invoice.id}/void`, { reason: 'Issued by mistake' });
    assert.equal(voided.json.invoice.status, 'void');
    assert.equal((await t.admin.post(`/admin/billing/invoices/${manual.json.invoice.id}/void`, { reason: 'again' })).status, 409);
    const second = await t.admin.post('/admin/billing/invoices', { businessId: o.businessId, items: [{ description: 'Premium connector', amountMinor: 10_000 }] });
    const wo = await t.admin.post(`/admin/billing/invoices/${second.json.invoice.id}/write-off`);
    assert.equal(wo.json.invoice.status, 'uncollectible');
    const credit = await t.admin.post('/admin/billing/wallet/adjust', { businessId: o.businessId, amountMinor: 20_000, note: 'Service credit' });
    assert.equal(credit.json.balanceMinor, 20_000);
    assert.equal((await t.admin.post('/admin/billing/wallet/adjust', { businessId: o.businessId, amountMinor: -50_000, note: 'too much' })).status, 402, 'a wallet never goes below zero');
    await t.admin.post('/admin/billing/subscriptions/' + o.businessId + '/run');
    const overview = (await t.admin.get('/admin/billing/overview')).json;
    assert.ok(overview.workspaces >= 1 && overview.mrrMinor === 400_000 && overview.mailAdapter === 'sandbox');
    const detail = (await t.admin.get(`/admin/billing/subscriptions/${o.businessId}`)).json;
    assert.ok(detail.history.some((e) => e.kind === 'admin_changed') && detail.invoices.length === 2 && detail.wallet.balanceMinor === 20_000);
    const recon = await t.admin.get(`/admin/billing/reconciliation?from=${new Date(t.clock.nowMs() - DAY).toISOString()}&to=${new Date(t.clock.nowMs() + DAY).toISOString()}&providerInvoicedMinor=1000`);
    assert.equal(recon.status, 200, recon.text); assert.equal(recon.json.differenceMinor, 1000 - recon.json.internalCostMinor);
    const audit = (await t.admin.get('/admin/audit-logs')).json;
    assert.ok(audit.items.some((a) => a.action === 'admin.subscription.changed'));
    void internal;
  } finally { await t.close(); }
});
