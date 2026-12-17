import test from 'node:test';
import assert from 'node:assert/strict';
import { BUSINESS_ROLES } from '../../packages/contracts/src/index.mjs';
import { PASSWORD, createOwner, startTestApp } from '../helpers/test-app.mjs';
import { mfaOff } from '../helpers/integration-fixtures.mjs';
import { setupWorkflows, startVoiceApp } from '../helpers/workflow-fixtures.mjs';

const loadDraft = async (w, id) => { const r = await w.call('get', `/workflows/${id}`); return { revision: r.json.workflow.draftRevision, definition: structuredClone(r.json.definition), body: r.json }; };
const draftOf = (w, id, mutate) => async () => { const d = await loadDraft(w, id); mutate(d.definition); return w.call('put', `/workflows/${id}/draft`, { revision: d.revision, definition: d.definition }); };

test('the catalog describes every box, trigger, operator and picker the builder needs', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const { json, status } = await w.call('get', '/workflow-catalog');
    assert.equal(status, 200);
    const types = json.nodes.map((n) => n.type);
    for (const type of ['trigger', 'condition', 'wait', 'place_call', 'voice_prompt', 'dtmf_input', 'agent_transfer', 'ai_conversation', 'end_call', 'retry', 'send_message', 'update_order', 'update_external', 'create_ticket', 'schedule_callback', 'notify_staff', 'update_customer', 'end']) assert.ok(types.includes(type), type);
    // Phase 6 switched the AI conversation box on (it was the one box reserved in Phase 5)
    assert.equal(json.nodes.find((n) => n.type === 'ai_conversation').available, true);
    assert.deepEqual(json.nodes.find((n) => n.type === 'ai_conversation').handles.map((h) => h.id), ['completed', 'handoff', 'unavailable', 'no_response']);
    // Phase 8 part 2 switched the inbound webhook trigger on (it was reserved since Phase 5)
    assert.deepEqual(json.triggers.filter((x) => x.available).map((x) => x.id).sort(), ['api_event', 'inbound_webhook', 'manual', 'order_status', 'payment_due', 'schedule']);
    assert.equal(json.triggers.find((x) => x.id === 'inbound_webhook').available, true);
    for (const field of ['order.status', 'order.total', 'order.item_names', 'customer.language', 'customer.segment', 'contact.in_window', 'business.is_open', 'previous_call.outcome', 'run.call_attempts', 'agents.available_count']) assert.ok(json.conditionFields.some((f) => f.id === field), field);
    assert.ok(json.variables.some((x) => x.id === 'customer_name')); assert.ok(json.eventTypes.includes('payment.due')); assert.equal(json.limits.maxNodes, 60);
    const templates = await w.call('get', '/workflow-templates');
    assert.equal(templates.json.items.length, 11, "ten use-case templates (plan section 3) and, since Phase 6, one with the AI assistant");
    const preview = await w.call('get', '/workflow-templates/order_confirmation');
    assert.equal(preview.json.definition.nodes.some((n) => n.type === 'dtmf_input'), true);
    assert.equal((await w.call('get', '/workflow-templates/nope')).status, 404);
  } finally { await t.close(); }
});

test('a new empty workflow cannot be published until it is built, and says what is missing', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Blank', environment: 'test' });
    assert.equal(made.status, 201); assert.equal(made.json.workflow.status, 'draft'); assert.equal(made.json.validation.ok, false);
    const id = made.json.workflow.id;
    const codes = made.json.validation.issues.map((i) => i.code);
    assert.ok(codes.includes('no_end')); assert.ok(codes.includes('exit_missing'));
    const checks = await w.call('post', `/workflows/${id}/checks`);
    assert.equal(checks.json.ok, false); assert.equal(checks.json.checks, null);
    const published = await w.call('post', `/workflows/${id}/publish`, {});
    assert.equal(published.status, 422);
  } finally { await t.close(); }
});

test('publishing needs the checks to have passed on exactly this draft', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Gate', environment: 'test', templateKey: 'customer_callback' });
    const id = made.json.workflow.id;
    const early = await w.call('post', `/workflows/${id}/publish`, {});
    assert.equal(early.status, 409); assert.match(early.json.error.message, /checks/i);
    const checked = await w.call('post', `/workflows/${id}/checks`);
    assert.equal(checked.json.ok, true); assert.equal(checked.json.checks.failureCount, 0); assert.equal(checked.json.checks.coverage.ratio, 1);
    const edited = await draftOf(w, id, (d) => { d.nodes.find((n) => n.id === 'callback').config.dueMinutes = 45; })();
    assert.equal(edited.status, 200); assert.equal(edited.json.workflow.lastSimulation.current, false, 'the old check no longer describes the draft');
    const stale = await w.call('post', `/workflows/${id}/publish`, {});
    assert.equal(stale.status, 409); assert.match(stale.json.error.message, /changed since the last check/);
    await w.call('post', `/workflows/${id}/checks`);
    const ok = await w.call('post', `/workflows/${id}/publish`, { note: 'first' });
    assert.equal(ok.status, 200); assert.equal(ok.json.version.version, 1); assert.equal(ok.json.workflow.status, 'paused', 'published, not yet switched on'); assert.equal(ok.json.workflow.hasUnpublishedChanges, false);
    const again = await w.call('post', `/workflows/${id}/publish`, {});
    assert.equal(again.status, 409); assert.match(again.json.error.message, /Nothing has changed since version 1/);
  } finally { await t.close(); }
});

test('moving a box changes the layout, not the logic: no new revision and the check stays valid', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Layout', environment: 'test', templateKey: 'customer_callback' });
    const id = made.json.workflow.id; await w.call('post', `/workflows/${id}/checks`);
    const before = await loadDraft(w, id);
    const moved = await draftOf(w, id, (d) => { d.nodes[0].position = { x: 500, y: 500 }; d.nodes[1].label = 'Renamed'; })();
    assert.equal(moved.json.workflow.draftRevision, before.revision); assert.equal(moved.json.workflow.lastSimulation.current, true);
  } finally { await t.close(); }
});

test('saving with an old revision is refused so two editors never overwrite each other', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Two editors', environment: 'test', templateKey: 'customer_callback' });
    const id = made.json.workflow.id; const first = await loadDraft(w, id);
    const a = await w.call('put', `/workflows/${id}/draft`, { revision: first.revision, name: 'Renamed by A', description: 'x' });
    assert.equal(a.status, 200);
    first.definition.nodes.find((n) => n.id === 'callback').config.dueMinutes = 99;
    const b = await w.call('put', `/workflows/${id}/draft`, { revision: first.revision, definition: first.definition });
    assert.equal(b.status, 200, 'a rename does not change the logic, so the revision did not move');
    const c = await w.call('put', `/workflows/${id}/draft`, { revision: first.revision, definition: (() => { const d = structuredClone(first.definition); d.nodes.find((n) => n.id === 'callback').config.dueMinutes = 12; return d; })() });
    assert.equal(c.status, 409); assert.match(c.json.error.message, /newer version/);
  } finally { await t.close(); }
});

test('published versions are immutable and an older one can be made current again', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const { id } = await w.create('customer_callback', { name: 'Versions', activate: false });
    await draftOf(w, id, (d) => { d.nodes.find((n) => n.id === 'callback').config.dueMinutes = 90; })();
    await w.call('post', `/workflows/${id}/checks`);
    const v2 = await w.call('post', `/workflows/${id}/publish`, { note: 'slower' }); assert.equal(v2.json.version.version, 2);
    const list = await w.call('get', `/workflows/${id}/versions`);
    assert.deepEqual(list.json.items.map((v) => v.version), [2, 1]);
    const row = t.app.core.db.table('workflow_versions').find((v) => v.definition_id === id)[0];
    await assert.rejects(() => t.app.core.db.transaction(async () => t.app.core.db.table('workflow_versions').update(row.id, { note: 'tampered' })), /append-only|cannot be (updated|changed)|immutable/i);
    const v1 = list.json.items.find((v) => v.version === 1);
    const detail = await w.call('get', `/workflows/${id}/versions/${v1.id}`);
    assert.equal(detail.json.version.definition.nodes.find((n) => n.id === 'callback').config.dueMinutes, 30);
    const back = await w.call('post', `/workflows/${id}/versions/${v1.id}/rollback`);
    assert.equal(back.status, 200); assert.equal(back.json.workflow.activeVersionId, v1.id); assert.equal(back.json.workflow.publishedVersion, 2);
    assert.equal((await w.call('post', `/workflows/${id}/versions/${v1.id}/rollback`)).status, 409, 'already current');
    const load = await w.call('post', `/workflows/${id}/versions/${v1.id}/use-as-draft`);
    assert.equal(load.json.definition.nodes.find((n) => n.id === 'callback').config.dueMinutes, 30);
    assert.equal(load.json.workflow.lastSimulation, null, 'a loaded draft has to be checked again');
  } finally { await t.close(); }
});

test('an inbound webhook trigger needs an event name before it can be published', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'From a connector', environment: 'test', templateKey: 'customer_callback' });
    const id = made.json.workflow.id;
    await draftOf(w, id, (d) => { d.nodes[0].config = { trigger: 'inbound_webhook' }; })();
    const checks = await w.call('post', `/workflows/${id}/checks`);
    assert.equal(checks.json.ok, false);
    assert.ok(checks.json.validation.issues.some((i) => i.code === 'event_name'));
    assert.ok(!checks.json.validation.issues.some((i) => i.code === 'trigger_unavailable'));
  } finally { await t.close(); }
});


test('a workflow with calls cannot be switched on without an active provider in its environment', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const live = await w.create('order_confirmation', { name: 'Live one', environment: 'live', activate: false });
    const on = await w.call('post', `/workflows/${live.id}/activate`);
    assert.equal(on.status, 409); assert.match(on.json.error.message, /live voice provider/);
    const blocked = await w.call('post', '/workflows', { name: 'Live two', environment: 'live', templateKey: 'order_confirmation' });
    const pub = await (async () => { await w.call('post', `/workflows/${blocked.json.workflow.id}/checks`); return w.call('post', `/workflows/${blocked.json.workflow.id}/publish`, { activate: true }); })();
    assert.equal(pub.status, 409);
  } finally { await t.close(); }
});

test('a test workflow is promoted to live as a draft that must be checked and published again', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const { id } = await w.create('customer_callback', { name: 'Promote me' });
    const promoted = await w.call('post', `/workflows/${id}/promote`, {});
    assert.equal(promoted.status, 200); assert.equal(promoted.json.workflow.environment, 'live'); assert.equal(promoted.json.workflow.status, 'draft'); assert.equal(promoted.json.workflow.publishedVersion, 0);
    assert.equal((await w.call('post', `/workflows/${id}/promote`, {})).status, 409, 'a live one with this name exists');
    assert.equal((await w.call('post', `/workflows/${id}/promote`, { replaceDraft: true })).status, 200);
    const unpublished = await w.call('post', '/workflows', { name: 'Unpublished', environment: 'test', templateKey: 'customer_callback' });
    assert.equal((await w.call('post', `/workflows/${unpublished.json.workflow.id}/promote`, {})).status, 409);
    const live = promoted.json.workflow.id;
    assert.equal((await w.call('post', `/workflows/${live}/promote`, {})).status, 409, 'only test workflows are promoted');
  } finally { await t.close(); }
});

test('duplicate names get a number and duplicating copies the draft', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const a = await w.call('post', '/workflows', { name: 'Same', environment: 'test', templateKey: 'customer_callback' });
    const b = await w.call('post', '/workflows', { name: 'Same', environment: 'test' });
    assert.equal(a.json.workflow.name, 'Same'); assert.equal(b.json.workflow.name, 'Same (2)');
    const copy = await w.call('post', `/workflows/${a.json.workflow.id}/duplicate`, {});
    assert.equal(copy.status, 201); assert.equal(copy.json.workflow.name, 'Same copy'); assert.equal(copy.json.workflow.draftHash, a.json.workflow.draftHash);
    const list = await w.call('get', '/workflows?environment=test');
    assert.equal(list.json.items.length, 3);
  } finally { await t.close(); }
});

test('the simulator plays the draft with a chosen scenario and never touches orders or calls', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const made = await w.call('post', '/workflows', { name: 'Simulated', environment: 'test', templateKey: 'order_confirmation' });
    const id = made.json.workflow.id;
    const sim = await w.call('post', `/workflows/${id}/simulate`, { scenario: { values: { 'order.status': 'PENDING' }, calls: [{ result: 'answered', keys: ['3'] }] } });
    assert.equal(sim.status, 200); assert.equal(sim.json.ok, true); assert.equal(sim.json.run.outcome, 'cancellation_requested');
    assert.ok(sim.json.run.transcript.some((x) => x.kind === 'press' && /presses 3/.test(x.text)));
    assert.equal(w.calls().length, 0); assert.equal(t.app.core.db.table('workflow_executions').count(() => true), 0);
    const skipped = await w.call('post', `/workflows/${id}/simulate`, { scenario: { values: { 'order.status': 'CONFIRMED' } } });
    assert.equal(skipped.json.run.outcome, 'not_needed');
  } finally { await t.close(); }
});

test('changes to workflows are audited', async () => {
  const t = await startVoiceApp();
  try {
    const w = await setupWorkflows(t);
    const { id } = await w.create('customer_callback', { name: 'Audited' });
    await w.call('post', `/workflows/${id}/pause`); await w.call('post', `/workflows/${id}/archive`);
    const actions = t.app.core.db.table('audit_logs').find((a) => a.business_id === w.businessId && a.action.startsWith('workflow.')).map((a) => a.action);
    for (const action of ['workflow.created', 'workflow.published', 'workflow.paused', 'workflow.archived']) assert.ok(actions.includes(action), `${action} in ${actions}`);
  } finally { await t.close(); }
});

test('workflows of one workspace are invisible to another and every role gets exactly its permissions', async () => {
  const t = await startTestApp({ env: mfaOff });
  try {
    const owner = await createOwner(t, 'owner@a.test');
    const made = await owner.client.post(`/businesses/${owner.businessId}/workflows`, { name: 'Private', environment: 'test', templateKey: 'customer_callback' });
    assert.equal(made.status, 201); const id = made.json.workflow.id;
    const other = await createOwner(t, 'owner@b.test', { workspace: 'Other Store' });
    for (const [method, path] of [['get', `/workflows/${id}`], ['post', `/workflows/${id}/archive`], ['get', `/workflows/${id}/versions`], ['get', `/workflows/${id}/analytics`]]) {
      const r = await other.client[method](`/businesses/${other.businessId}${path}`, method === 'post' ? {} : undefined);
      assert.equal(r.status, 404, `${path}: ${r.text}`);
    }
    assert.equal((await other.client.get(`/businesses/${owner.businessId}/workflows`)).status, 404, 'not a member: the workspace is not even acknowledged');
    const roles = {};
    for (const role of BUSINESS_ROLES.filter((r) => r !== 'business_owner')) {
      const c = t.client(); const email = `${role.replace('_', '-')}@a.test`;
      await c.register(email, role); await owner.client.post(`/businesses/${owner.businessId}/members`, { email, role });
      await c.refresh(); await c.post('/session/switch-business', { businessId: owner.businessId }); roles[role] = c;
    }
    const can = { read: ['business_admin', 'campaign_manager', 'analyst'], manage: ['business_admin', 'campaign_manager'], publish: ['business_admin', 'campaign_manager'] };
    for (const [role, c] of Object.entries(roles)) {
      const read = await c.get(`/businesses/${owner.businessId}/workflows`);
      assert.equal(read.status === 200, can.read.includes(role), `${role} read ${read.status}`);
      const manage = await c.post(`/businesses/${owner.businessId}/workflows`, { name: `By ${role}`, environment: 'test' });
      assert.equal(manage.status === 201, can.manage.includes(role), `${role} manage ${manage.status}`);
      const publish = await c.post(`/businesses/${owner.businessId}/workflows/${id}/pause`);
      assert.equal(publish.status !== 403, can.publish.includes(role), `${role} publish ${publish.status}`);
    }
    void PASSWORD;
  } finally { await t.close(); }
});
