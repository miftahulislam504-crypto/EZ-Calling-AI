import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { settle } from '../helpers/integration-fixtures.mjs';

const attemptRows = (t) => t.app.core.db.table('call_attempts').find(() => true).sort((a, b) => a.created_at.localeCompare(b.created_at));
const route = (v, env = 'test') => `/businesses/${v.businessId}/provider-route?environment=${env}`;
const putRoute = (v, body) => v.owner.client.put(`/businesses/${v.businessId}/provider-route`, { environment: 'test', ...body });

/** A second sandbox line next to the first one set up by setupVoice. */
async function addLine(v, label = 'Backup line', extra = {}) {
  const r = await v.owner.client.post(`/businesses/${v.businessId}/provider-accounts`, { environment: 'test', provider: 'sandbox', label, callerId: '+8809600000001', isDefault: false, ...extra });
  assert.equal(r.status, 201, r.text);
  return r.json.account;
}
const sandboxOf = (t, accountId) => t.services.providers.adapterFor(t.services.providers.getById(accountId)).sandbox;
async function placeAndRun(t, v) {
  await v.place(1); await v.advance(61);
  for (const a of t.services.providers.list(v.businessId)) await sandboxOf(t, a.id).idle();
  await settle(t);
}
function fakeAttempts(t, v, accountId, { count, submitState = 'accepted', outcome = 'answered' }) {
  return t.app.core.db.transaction(async () => {
    const table = t.app.core.db.table('call_attempts');
    for (let i = 0; i < count; i += 1) {
      const id = crypto.randomUUID(); const stamp = new Date(t.clock.nowMs() - 60_000).toISOString();
      table.insert({ id, business_id: v.businessId, call_id: crypto.randomUUID(), attempt_no: 1, job_id: null, provider_account_id: accountId, provider_call_id: null, client_reference: id, submit_state: submitState, step: 'done', ivr_state: {}, provider_outcome: outcome, customer_response: null, transfer_result: null, provider_status: null, started_at: stamp, answered_at: stamp, ended_at: stamp, duration_seconds: 30, cost_minor: 50, cost_source: 'estimate', error: null, reconcile_checks: 0, created_at: stamp, updated_at: stamp });
    }
  });
}

test('without a route the default account is used first; a priority route can put another account first', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t); const backup = await addLine(v);
    await placeAndRun(t, v);
    assert.equal(attemptRows(t)[0].provider_account_id, v.account.id, 'the default account carries the call when there is no route');
    const saved = await putRoute(v, { strategy: 'priority', members: [{ accountId: backup.id, priority: 1 }, { accountId: v.account.id, priority: 2 }] });
    assert.equal(saved.status, 200, saved.text); assert.equal(saved.json.route.members.length, 2);
    await placeAndRun(t, v);
    assert.equal(attemptRows(t).at(-1).provider_account_id, backup.id, 'the member with priority 1 is tried first');
    const read = await v.owner.client.get(route(v)); assert.equal(read.json.route.strategy, 'priority');
  } finally { await t.close(); }
});

test('a route refuses members that do not belong to the environment, duplicates, empty lists and unknown capabilities', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await putRoute(v, { members: [] })).status, 422);
    assert.equal((await putRoute(v, { members: [{ accountId: crypto.randomUUID() }] })).status, 422);
    assert.equal((await putRoute(v, { members: [{ accountId: v.account.id }, { accountId: v.account.id }] })).status, 422, 'an account listed twice');
    assert.equal((await putRoute(v, { members: [{ accountId: v.account.id }], requires: ['supportsMagic'] })).status, 422);
    assert.equal((await putRoute(v, { members: [{ accountId: v.account.id }], strategy: 'random' })).status, 422);
    assert.equal((await putRoute(v, { strategy: 'priority' })).status, 422, 'a new route needs members');
    assert.equal((await putRoute(v, { members: [{ accountId: v.account.id, purposes: ['spam'] }] })).status, 422);
    assert.equal((await v.owner.client.get(route(v))).json.route, null);
  } finally { await t.close(); }
});

test('failover: when the first member is paused by its circuit breaker the call goes to the next one', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t); const backup = await addLine(v);
    await putRoute(v, { strategy: 'priority', members: [{ accountId: v.account.id, priority: 1 }, { accountId: backup.id, priority: 2 }] });
    await t.app.core.db.transaction(async () => { t.app.core.db.table('provider_accounts').update(v.account.id, { circuit_open_until: new Date(t.clock.nowMs() + 10_800_000).toISOString(), consecutive_failures: 5 }); });
    await placeAndRun(t, v);
    assert.equal(attemptRows(t)[0].provider_account_id, backup.id, 'the open circuit is skipped');
    const preview = await v.owner.client.post(`/businesses/${v.businessId}/provider-route/preview`, { environment: 'test' });
    assert.equal(preview.json.chosenAccountId, backup.id);
    assert.equal(preview.json.candidates.find((c) => c.accountId === v.account.id).reason, 'circuit_open');
  } finally { await t.close(); }
});

test('lowest cost orders by the rates saved on the accounts, including the billing increment and the attempt fee', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { ratePerMinuteMinor: 200, billingIncrementSeconds: 60 });
    const cheap = await addLine(v, 'Cheap line', { ratePerMinuteMinor: 90, billingIncrementSeconds: 1, attemptFeeMinor: 5 });
    await putRoute(v, { strategy: 'lowest_cost', members: [{ accountId: v.account.id, priority: 1 }, { accountId: cheap.id, priority: 2 }] });
    const costs = await v.owner.client.get(`/businesses/${v.businessId}/provider-costs?environment=test`);
    assert.equal(costs.json.cheapestAccountId, cheap.id);
    assert.equal(costs.json.items.find((i) => i.accountId === cheap.id).estimatedPerMinuteCallMinor, 95);
    assert.equal(costs.json.items.find((i) => i.accountId === cheap.id).estimatedShortCallMinor, 35, 'a 20 second call is billed per second on this account');
    assert.equal(costs.json.items.find((i) => i.accountId === v.account.id).estimatedShortCallMinor, 200, 'and a full minute on the other');
    await placeAndRun(t, v);
    assert.equal(attemptRows(t)[0].provider_account_id, cheap.id);
  } finally { await t.close(); }
});

test('best health prefers the account that has been working, and an account with too little history is neutral, not trusted', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t); const second = await addLine(v);
    await fakeAttempts(t, v, v.account.id, { count: 12, submitState: 'rejected', outcome: 'failed' });
    await fakeAttempts(t, v, second.id, { count: 12 });
    await putRoute(v, { strategy: 'best_health', members: [{ accountId: v.account.id, priority: 1 }, { accountId: second.id, priority: 2 }] });
    const health = await v.owner.client.get(`/businesses/${v.businessId}/provider-health?environment=test`);
    const by = Object.fromEntries(health.json.items.map((i) => [i.accountId, i]));
    assert.ok(by[v.account.id].score < 50, `failing account scored ${by[v.account.id].score}`); assert.equal(by[second.id].score, 100); assert.equal(by[second.id].answerRate, 100);
    await placeAndRun(t, v);
    assert.equal(attemptRows(t).at(-1).provider_account_id, second.id);
    const third = await addLine(v, 'New line');
    const fresh = (await v.owner.client.get(`/businesses/${v.businessId}/provider-health?environment=test`)).json.items.find((i) => i.accountId === third.id);
    assert.equal(fresh.sampled, false); assert.equal(fresh.score, 70);
  } finally { await t.close(); }
});

test('weighted share is stable for one call and follows the weights over many calls', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t); const b = await addLine(v);
    await putRoute(v, { strategy: 'weighted', members: [{ accountId: v.account.id, weight: 9 }, { accountId: b.id, weight: 1 }] });
    const accounts = ['a', 'b'].length && t.app.core.db.table('provider_accounts').find((a) => a.business_id === v.businessId && a.environment === 'test');
    const first = (seed) => t.services.routing.rank({ businessId: v.businessId, environment: 'test', accounts, seed }).accounts[0].id;
    assert.equal(first('same'), first('same'), 'one seed always gives one answer');
    let main = 0; for (let i = 0; i < 1000; i += 1) if (first(`call-${i}`) === v.account.id) main += 1;
    assert.ok(main > 820 && main < 960, `the weight 9 account led ${main} of 1000`);
  } finally { await t.close(); }
});

test('a member cleared only for transactional calls is never used for promotional ones, and strict routes ignore other accounts', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t); const b = await addLine(v);
    await putRoute(v, { strategy: 'priority', strict: true, members: [{ accountId: v.account.id, priority: 1, purposes: ['transactional'] }, { accountId: b.id, priority: 2 }] });
    const pick = (purpose) => t.services.routing.preview({ businessId: v.businessId, environment: 'test', purpose }).chosenAccountId;
    assert.equal(pick('transactional'), v.account.id); assert.equal(pick('promotional'), b.id);
    const excluded = t.services.routing.preview({ businessId: v.businessId, environment: 'test', purpose: 'promotional' }).candidates.map((c) => c.accountId);
    assert.deepEqual(excluded, [b.id], 'the restricted account is not even a candidate');
    await putRoute(v, { members: [{ accountId: b.id }] }); // strict: the other active account is not used
    assert.deepEqual(t.services.routing.preview({ businessId: v.businessId, environment: 'test' }).candidates.map((c) => c.accountId), [b.id]);
    await putRoute(v, { strict: false });
    assert.equal(t.services.routing.preview({ businessId: v.businessId, environment: 'test' }).candidates.length, 2, 'loose mode appends accounts that are not members');
  } finally { await t.close(); }
});

test('required capabilities, pause and removal change selection; every change is audited', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t); const b = await addLine(v);
    await putRoute(v, { members: [{ accountId: b.id, priority: 1 }, { accountId: v.account.id, priority: 2 }], requires: ['supportsMediaStreaming'] });
    assert.equal(t.services.routing.preview({ businessId: v.businessId, environment: 'test' }).chosenAccountId, null, 'the sandbox has no media streaming, so nothing is eligible');
    await putRoute(v, { requires: [] });
    assert.equal(t.services.routing.preview({ businessId: v.businessId, environment: 'test' }).chosenAccountId, b.id);
    await putRoute(v, { status: 'paused' });
    assert.equal(t.services.routing.preview({ businessId: v.businessId, environment: 'test' }).chosenAccountId, v.account.id, 'a paused route falls back to the default order');
    assert.equal((await v.owner.client.del(route(v))).status, 200);
    assert.equal((await v.owner.client.del(route(v))).status, 404);
    const actions = t.app.core.db.table('audit_logs').find((e) => e.business_id === v.businessId && e.action.startsWith('provider_route.')).map((e) => e.action);
    assert.ok(['provider_route.created', 'provider_route.updated', 'provider_route.removed'].every((a) => actions.includes(a)), actions.join());
  } finally { await t.close(); }
});

test('advice names unhealthy accounts, a cheaper healthy account and the missing failover, and applies nothing', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const solo = (await v.owner.client.get(`/businesses/${v.businessId}/provider-route/advice?environment=test`)).json.advice;
    assert.ok(solo.some((a) => a.kind === 'single_provider'));
    const b = await addLine(v, 'Cheap line', { ratePerMinuteMinor: 40 });
    await fakeAttempts(t, v, b.id, { count: 12 });
    t.services.routing.invalidate();
    const two = (await v.owner.client.get(`/businesses/${v.businessId}/provider-route/advice?environment=test`)).json.advice;
    assert.ok(two.some((a) => a.kind === 'no_route'));
    assert.ok(two.some((a) => a.kind === 'cheaper_account' && a.accountId === b.id), JSON.stringify(two));
    await fakeAttempts(t, v, v.account.id, { count: 12, submitState: 'rejected', outcome: 'failed' }); t.services.routing.invalidate();
    const bad = (await v.owner.client.get(`/businesses/${v.businessId}/provider-route/advice?environment=test`)).json.advice;
    assert.ok(bad.some((a) => a.kind === 'unhealthy_account' && a.accountId === v.account.id));
    assert.equal((await v.owner.client.get(route(v))).json.route, null, 'advice never creates a route');
  } finally { await t.close(); }
});
