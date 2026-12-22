import test from 'node:test';
import assert from 'node:assert/strict';
import { setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';
import { HOUR, blank, get, seedCall } from '../helpers/insight-fixtures.mjs';

const P = (n, last) => `+880172${String(n).padStart(6, '0')}${last}`;
const base = (v) => `/businesses/${v.businessId}/insights`;
const SLOT = 'goodbye';

/** A second version of one prompt, created as a draft through Voice Studio like a person would. */
async function challengerVersion(v, slot = SLOT) {
  const list = await v.owner.client.get(`/businesses/${v.businessId}/voice/prompts`);
  const item = list.json.items.find((i) => i.key === slot);
  const made = await v.owner.client.post(`/businesses/${v.businessId}/voice/prompts`, { slot, text: `${item.published.text} আপনার সময়ের জন্য ধন্যবাদ।` });
  assert.equal(made.status, 201, made.text);
  return { control: item.published, challenger: made.json.prompt };
}
const makeExperiment = (v, scripts, extra = {}) => v.owner.client.post(`${base(v)}/experiments`, { environment: 'test', name: 'Friendlier goodbye', slot: SLOT, challengerScriptId: scripts.challenger.id, targetPerArm: 50, ...extra });

/** Calls given to an experiment arm, with the answers the arm should show, straight into the tables. */
async function seedArm(t, v, exp, variant, { answered, confirmed }) {
  const scriptId = variant === 'control' ? exp.control.id : exp.challenger.id; const at = t.clock.nowMs() - 2 * HOUR;
  for (let i = 0; i < answered; i += 1) {
    const callId = await seedCall(t, v, { createdMs: at, outcome: i < confirmed ? 'confirmed' : 'cancellation_requested', attempts: [{ startMs: at, response: i < confirmed ? 'confirm' : 'cancel_request' }] });
    await t.app.core.db.transaction(async () => t.app.core.db.table('experiment_assignments').insert(blank('experiment_assignments', { id: crypto.randomUUID(), business_id: v.businessId, experiment_id: exp.id, call_id: callId, variant, script_id: scriptId, assigned_at: new Date(at).toISOString() })));
  }
}

test('a running experiment gives each call one version for good, the split holds, and pausing returns every call to the published wording', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { maxConcurrentCalls: 50 })).status, 200);
    assert.equal((await v.owner.client.patch(`/businesses/${v.businessId}/provider-accounts/${v.account.id}`, { concurrencyLimit: 100, rateLimitPerMinute: 1000 })).status, 200);
    const s = await challengerVersion(v);
    const created = await makeExperiment(v, s); assert.equal(created.status, 201, created.text);
    const exp = created.json.experiment; assert.equal(exp.status, 'draft'); assert.equal(exp.control.id, s.control.id);
    const same = await makeExperiment(v, s); assert.equal(same.status, 409, 'the name is taken');
    const sameVersion = await makeExperiment(v, { challenger: s.control }, { name: 'Same twice' }); assert.equal(sameVersion.status, 422);
    const wrongSlot = await v.owner.client.post(`${base(v)}/experiments`, { environment: 'test', name: 'Wrong slot', slot: 'menu', challengerScriptId: s.challenger.id }); assert.equal(wrongSlot.status, 422);

    assert.equal((await v.owner.client.post(`${base(v)}/experiments/${exp.id}/promote`)).status, 409, 'nothing is published before the experiment is concluded with a winner');
    const started = await v.owner.client.post(`${base(v)}/experiments/${exp.id}/start`); assert.equal(started.status, 200, started.text);
    const second = await makeExperiment(v, s, { name: 'Overlapping' }); assert.equal(second.status, 201);
    const clash = await v.owner.client.post(`${base(v)}/experiments/${second.json.experiment.id}/start`); assert.equal(clash.status, 409, 'two experiments on the same prompt and calls cannot run together');

    for (let n = 1; n <= 24; n += 1) await v.place(1, { customer: { name: `C${n}`, phone: P(n, 1), language: 'bn' } });
    await v.advance(61); await v.drive(12);
    const rows = t.app.core.db.table('experiment_assignments').find((a) => a.experiment_id === exp.id);
    assert.equal(rows.length, 24, 'every call of the experiment was given a version');
    assert.equal(new Set(rows.map((r) => r.call_id)).size, 24);
    const arms = { control: rows.filter((r) => r.variant === 'control'), challenger: rows.filter((r) => r.variant === 'challenger') };
    assert.ok(arms.control.length >= 1 && arms.challenger.length >= 1, 'both versions were used');
    for (const r of rows) {
      const call = t.app.core.db.table('calls').get(r.call_id);
      assert.equal(call.snapshot.prompts[SLOT].version, r.variant === 'control' ? 1 : 2, 'the call played exactly the wording it was given');
      assert.equal(call.snapshot.prompts[SLOT].scriptId, r.script_id);
    }

    const noWinner = (await get(v, 'experiments?environment=test')).json.items.find((e) => e.id === exp.id);
    assert.equal(noWinner.stats.verdict, 'collecting'); assert.equal(noWinner.stats.pValue, null, 'no p value is shown before both versions reach the target');
    assert.equal(noWinner.stats.ready, false); assert.match(noWinner.stats.note, /until both versions have reached/);

    // One call, many attempts: the version never changes.
    await v.place(4, { customer: { name: 'Retry', phone: P(99, 4), language: 'bn' } });
    await v.advance(61); await v.advance(35); await v.advance(35);
    const retryCall = t.app.core.db.table('calls').find((c) => c.phone === P(99, 4))[0];
    assert.ok(retryCall.attempt_count >= 2, 'the unanswered call was retried');
    const mine = t.app.core.db.table('experiment_assignments').find((a) => a.call_id === retryCall.id);
    assert.equal(mine.length, 1); assert.equal(retryCall.snapshot.prompts[SLOT].scriptId, mine[0].script_id);

    // Pause: new calls play the published wording and are not part of the experiment.
    const before = t.app.core.db.table('experiment_assignments').find((a) => a.experiment_id === exp.id).length;
    assert.equal((await v.owner.client.post(`${base(v)}/experiments/${exp.id}/pause`)).status, 200);
    await v.place(1, { customer: { name: 'After', phone: P(100, 1), language: 'bn' } }); await v.advance(61);
    assert.equal(t.app.core.db.table('experiment_assignments').find((a) => a.experiment_id === exp.id).length, before);
    const last = t.app.core.db.table('calls').find((c) => c.phone === P(100, 1))[0];
    assert.equal(last.snapshot.prompts[SLOT].version, 1);
  } finally { await t.close(); }
});

test('a winner appears only after both versions reach the target, and publishing the winner is a separate step by a person', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const s = await challengerVersion(v);
    const exp = (await makeExperiment(v, s)).json.experiment;
    await v.owner.client.post(`${base(v)}/experiments/${exp.id}/start`);
    await seedArm(t, v, exp, 'control', { answered: 60, confirmed: 30 });
    await seedArm(t, v, exp, 'challenger', { answered: 49, confirmed: 40 });
    const early = (await v.owner.client.get(`${base(v)}/experiments/${exp.id}`)).json.experiment.stats;
    assert.equal(early.ready, false); assert.equal(early.verdict, 'collecting'); assert.equal(early.pValue, null);
    assert.ok(early.interimPValue < 0.05, 'the interim number exists but is not offered as a result');
    await seedArm(t, v, exp, 'challenger', { answered: 11, confirmed: 9 });
    const done = (await v.owner.client.get(`${base(v)}/experiments/${exp.id}`)).json.experiment.stats;
    assert.equal(done.ready, true); assert.equal(done.verdict, 'challenger_better'); assert.ok(done.pValue < 0.01); assert.ok(done.difference > 0.2); assert.ok(done.ciLow > 0);
    assert.equal(done.control.confirmationRate, 0.5); assert.equal(done.challenger.answered, 60);

    const concluded = await v.owner.client.post(`${base(v)}/experiments/${exp.id}/conclude`, { winner: 'challenger', note: 'Clearly better' });
    assert.equal(concluded.status, 200, concluded.text); assert.equal(concluded.json.experiment.status, 'concluded'); assert.equal(concluded.json.experiment.stopReason, 'target_reached');
    assert.ok(concluded.json.experiment.result.ready, 'the numbers at the time of the decision are kept');
    const stillOld = (await v.owner.client.get(`/businesses/${v.businessId}/voice/prompts`)).json.items.find((i) => i.key === SLOT);
    assert.equal(stillOld.published.version, 1, 'concluding publishes nothing');
    const promoted = await v.owner.client.post(`${base(v)}/experiments/${exp.id}/promote`); assert.equal(promoted.status, 200, promoted.text);
    const now = (await v.owner.client.get(`/businesses/${v.businessId}/voice/prompts`)).json.items.find((i) => i.key === SLOT);
    assert.equal(now.published.version, 2);
    assert.equal((await v.owner.client.post(`${base(v)}/experiments/${exp.id}/conclude`, { winner: 'none' })).status, 409);
    const audit = (await v.owner.client.get(`/businesses/${v.businessId}/audit-logs?action=experiment.promoted`)).json.items;
    assert.equal(audit.length, 1);
  } finally { await t.close(); }
});

test('no clear difference is reported as exactly that, and a lopsided split is called out instead of trusted', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const s = await challengerVersion(v);
    const exp = (await makeExperiment(v, s)).json.experiment;
    await seedArm(t, v, exp, 'control', { answered: 60, confirmed: 36 });
    await seedArm(t, v, exp, 'challenger', { answered: 60, confirmed: 37 });
    const r = (await v.owner.client.get(`${base(v)}/experiments/${exp.id}`)).json.experiment.stats;
    assert.equal(r.ready, true); assert.equal(r.verdict, 'no_clear_difference');

    const exp2 = (await makeExperiment(v, s, { name: 'Lopsided', slot: SLOT })).json.experiment;
    await seedArm(t, v, exp2, 'control', { answered: 120, confirmed: 70 });
    await seedArm(t, v, exp2, 'challenger', { answered: 55, confirmed: 33 });
    const lop = (await v.owner.client.get(`${base(v)}/experiments/${exp2.id}`)).json.experiment.stats;
    assert.equal(lop.ready, true); assert.equal(lop.splitMismatch, true); assert.equal(lop.verdict, 'split_mismatch');
  } finally { await t.close(); }
});

test('the safety stop pauses an experiment whose new wording is clearly worse, and tells the team', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const s = await challengerVersion(v);
    const exp = (await makeExperiment(v, s)).json.experiment;
    await v.owner.client.post(`${base(v)}/experiments/${exp.id}/start`);
    await seedArm(t, v, exp, 'control', { answered: 60, confirmed: 45 });
    await seedArm(t, v, exp, 'challenger', { answered: 60, confirmed: 20 });
    const done = await t.services.insights.scanAll();
    assert.equal(done.paused, 1);
    const after = (await v.owner.client.get(`${base(v)}/experiments/${exp.id}`)).json.experiment;
    assert.equal(after.status, 'paused'); assert.equal(after.stopReason, 'guardrail'); assert.equal(after.winner, null, 'the safety stop decides nothing about a winner');
    const notices = t.app.core.db.table('notifications').find((n) => n.business_id === v.businessId && n.source_type === 'experiment');
    assert.equal(notices.length, 1); assert.match(notices[0].title, /was paused/);
    assert.equal((await t.services.insights.scanAll()).paused, 0, 'it is not paused twice');
  } finally { await t.close(); }
});

test('a problem inside the experiment code never stops a call: the published wording is used', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const s = await challengerVersion(v);
    const exp = (await makeExperiment(v, s)).json.experiment;
    await v.owner.client.post(`${base(v)}/experiments/${exp.id}/start`);
    const table = t.app.core.db.table('experiment_assignments');
    const original = table.insert;
    table.insert = () => { throw new Error('storage unavailable'); };
    try {
      await v.place(1, { customer: { name: 'Safe', phone: P(7, 1), language: 'bn' } }); await v.advance(61);
    } finally { table.insert = original; }
    assert.equal(table.find((a) => a.experiment_id === exp.id).length, 0, 'the failed assignment left nothing behind');
    const call = t.app.core.db.table('calls').find((c) => c.phone === P(7, 1))[0];
    assert.equal(call.final_outcome, 'confirmed', 'the call still ran to the end');
    assert.equal(call.snapshot.prompts[SLOT].version, 1);
  } finally { await t.close(); }
});

test('assignments of calls that were purged are cleaned up, and the results of the rest stay', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const s = await challengerVersion(v);
    const exp = (await makeExperiment(v, s)).json.experiment;
    await seedArm(t, v, exp, 'control', { answered: 3, confirmed: 2 });
    const rows = t.app.core.db.table('experiment_assignments').find((a) => a.experiment_id === exp.id);
    await t.app.core.db.transaction(async () => t.app.core.db.table('calls').delete(rows[0].call_id));
    await t.services.insights.scanAll();
    assert.equal(t.app.core.db.table('experiment_assignments').find((a) => a.experiment_id === exp.id).length, 2);
  } finally { await t.close(); }
});

test('experiments belong to one workspace and need the right permissions', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const s = await challengerVersion(v);
    const exp = (await makeExperiment(v, s)).json.experiment;
    const analyst = t.client(); await analyst.register('analyst2@example.com', 'analyst');
    await v.owner.client.post(`/businesses/${v.businessId}/members`, { email: 'analyst2@example.com', role: 'analyst' });
    await analyst.refresh(); await analyst.post('/session/switch-business', { businessId: v.businessId });
    assert.equal((await analyst.get(`${base(v)}/experiments/${exp.id}`)).status, 200);
    assert.equal((await analyst.post(`${base(v)}/experiments/${exp.id}/start`)).status, 403);
    assert.equal((await analyst.post(`${base(v)}/experiments`, { environment: 'test', name: 'Nope nope', slot: SLOT, challengerScriptId: s.challenger.id })).status, 403);
    const running = await v.owner.client.post(`${base(v)}/experiments/${exp.id}/start`); assert.equal(running.status, 200);
    assert.equal((await v.owner.client.delete(`${base(v)}/experiments/${exp.id}`)).status, 409, 'a running experiment cannot be deleted');
    await v.owner.client.post(`${base(v)}/experiments/${exp.id}/pause`);
    assert.equal((await v.owner.client.delete(`${base(v)}/experiments/${exp.id}`)).status, 200);
    assert.equal((await v.owner.client.get(`${base(v)}/experiments/${exp.id}`)).status, 404);
  } finally { await t.close(); }
});
