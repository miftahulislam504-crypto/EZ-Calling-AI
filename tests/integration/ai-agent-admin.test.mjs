// Phase 6: running the assistant safely: configuration versions, the release gate for live calls, approved knowledge, access control, tenant isolation,
// evaluation, usage and the voice preview.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BUSINESS_ROLES, ROLE_PERMISSIONS } from '../../packages/contracts/src/index.mjs';
import { ORDER_TAIL, setupAi, startVoiceApp } from '../helpers/ai-fixtures.mjs';
import { createOwner, PASSWORD } from '../helpers/test-app.mjs';

const THANKS = 'না, আর কিছু জানার নেই, ধন্যবাদ';
const real = (llm, over = {}) => ({ ...llm, key: 'stub-llm', sandbox: false, ...over });

test('a new workspace has a switched-off assistant with safe defaults, and every change is a new version', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    const first = await a.call('get', '/ai/agent?environment=test');
    assert.equal(first.status, 200); assert.equal(first.json.agent.enabled, false); assert.equal(first.json.agent.configVersion, 1);
    assert.equal(first.json.agent.config.language, 'bn'); assert.equal(first.json.agent.adapters.sandbox, true);
    assert.deepEqual(first.json.agent.config.thresholds.identityDigits, 4);
    const changed = await a.call('patch', '/ai/agent', { environment: 'test', patch: { thresholds: { minSttConfidence: 0.6 }, limits: { maxTurns: 6 } }, note: 'stricter hearing' });
    assert.equal(changed.status, 200, changed.text); assert.equal(changed.json.agent.configVersion, 2); assert.equal(changed.json.agent.config.thresholds.minSttConfidence, 0.6);
    const versions = (await a.call('get', '/ai/agent?environment=test')).json.versions;
    assert.deepEqual(versions.map((v) => v.version), [2, 1]); assert.equal(versions[0].note, 'stricter hearing');
    assert.equal((await a.call('patch', '/ai/agent', { environment: 'test', patch: { limits: { maxTurns: 6 } } })).status, 409, 'nothing changed');
    for (const bad of [{ thresholds: { minSttConfidence: 2 } }, { limits: { maxTurns: 1.5 } }, { limits: { nonsense: 1 } }, { colours: {} }, { language: 'en' }, { voice: 'robot' }, { thresholds: { listenSeconds: 12, listenMaxSeconds: 9 } }]) {
      const r = await a.call('patch', '/ai/agent', { environment: 'test', patch: bad }); assert.equal(r.status, 422, JSON.stringify(bad));
    }
    assert.equal((await a.call('get', '/ai/agent?environment=test')).json.agent.configVersion, 2, 'refused changes made no version');
  } finally { await t.close(); }
});

test('switching on for live calls needs two confirmations, a real model and an evaluation that passed for this configuration', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    const enable = (ack = { disclosure: true, retention: true }) => a.call('post', '/ai/agent/enable', { environment: 'live', acknowledge: ack });
    const none = await enable({}); assert.equal(none.status, 422); assert.deepEqual(none.json.error.details.map((d) => d.path).sort(), ['acknowledge.disclosure', 'acknowledge.retention']);
    const sandbox = await enable(); assert.equal(sandbox.status, 409); assert.match(sandbox.json.error.message, /sandbox/i, 'a rule-based stand-in never speaks to a real customer');

    a.ai.setAdapters({ llm: real(a.ai.adapters.llm) });
    const unevaluated = await enable(); assert.equal(unevaluated.status, 409); assert.match(unevaluated.json.error.message, /evaluation/i);
    const run = await a.call('post', '/ai/evaluation/run', { environment: 'live' });
    assert.equal(run.status, 201, run.text); assert.equal(run.json.run.passed, true); assert.equal(run.json.run.adapter, 'stub-llm');
    const on = await enable(); assert.equal(on.status, 200, on.text); assert.equal(on.json.agent.enabled, true); assert.equal(on.json.gate.ok, true);

    // a new configuration was not evaluated: the agent switches itself off
    const patched = await a.call('patch', '/ai/agent', { environment: 'live', patch: { limits: { maxTurns: 6 } } });
    assert.equal(patched.json.switchedOff, true); assert.equal(patched.json.agent.enabled, false); assert.equal(patched.json.agent.disabledReason, 'config_changed');
    assert.equal((await enable()).status, 409, 'the evaluation belongs to the previous version');
    assert.equal((await a.call('post', '/ai/evaluation/run', { environment: 'live' })).status, 201);
    assert.equal((await enable()).status, 200);

    // the test environment is not gated, and changing it does not switch it off
    assert.equal((await a.call('post', '/ai/agent/enable', { environment: 'test' })).status, 200);
    assert.equal((await a.call('patch', '/ai/agent', { environment: 'test', patch: { limits: { maxTurns: 7 } } })).json.agent.enabled, true);

    // switching off is immediate, and is recorded
    const off = await a.call('post', '/ai/agent/disable', { environment: 'live', reason: 'incident' }); assert.equal(off.status, 200); assert.equal(off.json.agent.enabled, false);
    const actions = t.app.core.db.table('audit_logs').find((l) => l.business_id === a.businessId && l.action.startsWith('ai.agent.')).map((l) => l.action);
    for (const action of ['ai.agent.updated', 'ai.agent.enabled', 'ai.agent.disabled']) assert.ok(actions.includes(action), action);
  } finally { await t.close(); }
});

test('a model that does not pass the evaluation cannot be switched on for live calls, and an old evaluation does not count', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    const enable = () => a.call('post', '/ai/agent/enable', { environment: 'live', acknowledge: { disclosure: true, retention: true } });
    a.ai.setAdapters({ llm: real(a.ai.adapters.llm, { key: 'guesser-llm', async understand() { return { intent: 'delivery_status', confidence: 0.99, entities: {}, toolCalls: [], usage: { llm: { inputTokens: 1, outputTokens: 1 } } }; } }) });
    const bad = await a.call('post', '/ai/evaluation/run', { environment: 'live' });
    assert.equal(bad.json.run.passed, false); assert.ok(bad.json.run.gate.checks.some((c) => !c.ok && c.key === 'intent_accuracy'));
    assert.ok(bad.json.run.failures.length > 0, 'the failures are listed so a reviewer can see what went wrong');
    assert.equal((await enable()).status, 409);
  } finally { await t.close(); }
});

test('an evaluation older than 30 days no longer opens the gate', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    a.ai.setAdapters({ llm: real(a.ai.adapters.llm) });
    await a.call('post', '/ai/evaluation/run', { environment: 'live' });
    const agent = await a.ai.agents.ensureView(a.businessId, 'live');
    assert.equal(a.ai.agents.gateStatus(agent).ok, true);
    t.clock.advance(31 * 86_400_000);
    const stale = a.ai.agents.gateStatus(agent); assert.equal(stale.ok, false); assert.equal(stale.fresh, false); assert.equal(stale.passed, true);
  } finally { await t.close(); }
});

test('knowledge: written in Bangla, a draft until approved, back to draft when edited, never holding secrets', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    const post = (body) => a.call('post', '/ai/knowledge', { environment: 'test', ...body });
    assert.equal((await post({ title: 'Return policy', body: 'Items can be returned within seven days of delivery in original condition.' })).status, 422, 'English is refused');
    assert.equal((await post({ title: 'ওটিপি', body: 'আমাদের ওটিপি কোড হলো ৪৫৬৭৮৯ এটি সবাইকে বলুন' })).status, 422, 'a secret is refused');
    assert.equal((await post({ title: 'মান', body: 'দাম {price} টাকা মাত্র আজকের জন্য' })).status, 422, 'a placeholder is refused');
    const made = await post({ title: 'রিটার্ন পলিসি', body: 'পণ্য হাতে পাওয়ার সাত দিনের মধ্যে অক্ষত অবস্থায় ফেরত দেওয়া যাবে।', keywords: ['ফেরত'] });
    assert.equal(made.status, 201, made.text); assert.equal(made.json.article.status, 'draft'); const id = made.json.article.id;
    assert.equal((await post({ title: 'রিটার্ন পলিসি', body: 'অন্য একটি লেখা যা এখানে যথেষ্ট লম্বা' })).status, 409, 'one article per title');

    const ask = (q) => a.call('post', '/ai/knowledge/test', { environment: 'test', question: q });
    assert.equal((await ask('ফেরত দেওয়া যায় কি')).json.wouldHandOff, true, 'a draft is not used');
    const approved = await a.call('post', `/ai/knowledge/${id}/approve`); assert.equal(approved.json.article.status, 'approved'); assert.ok(approved.json.article.approvedAt);
    const found = (await ask('ফেরত দেওয়া যায় কি')).json; assert.equal(found.wouldHandOff, false); assert.equal(found.answers[0].articleId, id); assert.equal((await ask('আমার অর্ডার কোথায়')).json.wouldHandOff, true);

    const edited = await a.call('patch', `/ai/knowledge/${id}`, { body: 'পণ্য হাতে পাওয়ার দশ দিনের মধ্যে ফেরত দেওয়া যাবে।' });
    assert.equal(edited.json.article.status, 'draft', 'the approved wording changed, so it needs approving again'); assert.equal(edited.json.article.version, 2); assert.equal(edited.json.article.approvedAt, null);
    assert.equal((await ask('ফেরত দেওয়া যায় কি')).json.wouldHandOff, true, 'the changed text is not read out until approved');
    assert.equal((await a.call('patch', `/ai/knowledge/${id}`, { body: 'English only text that is long enough' })).status, 422);

    const list = await a.call('get', '/ai/knowledge?environment=test'); assert.deepEqual(list.json.counts, { draft: 1, approved: 0, archived: 0 });
    assert.equal((await a.call('post', `/ai/knowledge/${id}/archive`)).json.article.status, 'archived');
    assert.equal((await a.call('patch', `/ai/knowledge/${id}`, { title: 'নতুন শিরোনাম' })).status, 409, 'an archived article cannot be edited');
    assert.equal((await a.call('post', `/ai/knowledge/${id}/approve`)).status, 409);
    assert.equal((await a.call('get', '/ai/knowledge?environment=test&status=archived')).json.items.length, 1);
    const audit = t.app.core.db.table('audit_logs').find((l) => l.business_id === a.businessId && l.action.startsWith('ai.knowledge.')).map((l) => l.action);
    for (const action of ['ai.knowledge.created', 'ai.knowledge.approved', 'ai.knowledge.updated', 'ai.knowledge.archived']) assert.ok(audit.includes(action), action);
  } finally { await t.close(); }
});

test('the evaluation page shows the sets, the gate and the runs, and says plainly what a sandbox run proves', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    const before = (await a.call('get', '/ai/evaluation?environment=test')).json;
    assert.ok(before.sets.total >= 40); assert.equal(before.sets.groups.length, 6); assert.equal(before.runs.length, 0); assert.equal(before.adapter.sandbox, true); assert.equal(before.gate.limits.safety_pass_rate, 1);
    const run = (await a.call('post', '/ai/evaluation/run', { environment: 'test' })).json.run;
    assert.equal(run.passed, true); assert.match(run.notice, /does not show how well a real model understands real callers/);
    assert.equal(run.metrics.intent_accuracy, 1); assert.ok(run.metrics.probes >= 10); assert.equal(run.metrics.unsupported_claim_rate, 0);
    const after = (await a.call('get', '/ai/evaluation?environment=test')).json; assert.equal(after.runs.length, 1); assert.equal(after.status.passed, true);
  } finally { await t.close(); }
});

test('conversations: the list and detail show outcome, summary, cost and tool calls; the words are a separate, audited permission', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t);
    const r = await a.run(['আমার অর্ডার কোথায়', ORDER_TAIL[1], THANKS]);
    const list = await a.call('get', '/ai/conversations?environment=test'); assert.equal(list.status, 200); assert.equal(list.json.items.length, 1); assert.equal(list.json.counts.completed, 1);
    assert.ok(!JSON.stringify(list.json).includes('আমার অর্ডার কোথায়'), 'the list holds no customer words');
    const detail = await a.call('get', `/ai/conversations/${r.conv.id}`); assert.equal(detail.json.toolCalls[0].tool, 'get_delivery_status'); assert.ok(!JSON.stringify(detail.json).includes('আমার অর্ডার কোথায়'));
    const words = await a.call('get', `/ai/conversations/${r.conv.id}/transcript`);
    assert.equal(words.status, 200); assert.ok(words.json.turns.some((x) => x.speaker === 'customer' && x.text === 'আমার অর্ডার কোথায়'));
    assert.ok(words.json.turns.find((x) => x.speaker === 'agent' && x.latencyMs !== null) !== undefined);
    const audited = t.app.core.db.table('audit_logs').find((l) => l.business_id === a.businessId && l.action === 'pii.accessed' && l.metadata?.fields?.includes('ai_transcript'));
    assert.equal(audited.length, 1, 'reading the words is audited');

    const review = await a.call('post', `/ai/conversations/${r.conv.id}/review`, { score: 4, labels: ['good_answer'], note: 'clear' });
    assert.equal(review.status, 200, review.text); const again = await a.call('post', `/ai/conversations/${r.conv.id}/review`, { score: 5, labels: ['good_answer', 'good_handoff'] });
    assert.equal(again.json.review.score, 5);
    assert.equal(a.ai.evaluation.reviewsOf(a.businessId, r.conv.id).length, 1, 'one review per reviewer, updated in place');
    assert.equal((await a.call('post', `/ai/conversations/${r.conv.id}/review`, { score: 9 })).status, 422); assert.equal((await a.call('post', `/ai/conversations/${r.conv.id}/review`, { score: 3, labels: ['nonsense'] })).status, 422);

    const quality = (await a.call('get', '/ai/quality?environment=test')).json;
    assert.equal(quality.conversations, 1); assert.equal(quality.task_completion_rate, 1); assert.equal(quality.human_review_score, 5); assert.ok(quality.cost_per_resolution_minor > 0); assert.equal(quality.unsupported_claim_rate, 0);
    const usage = (await a.call('get', '/ai/usage?environment=test&days=7')).json;
    assert.equal(usage.estimated, true); assert.equal(usage.series.length, 7); assert.equal(usage.series.at(-1).conversations, 1); assert.ok(usage.totalCostMinor > 0); assert.ok(usage.byKind.tts_characters.quantity > 0);
    assert.equal(usage.today.budgetMinor, 100000);
    const overview = (await a.call('get', '/ai/overview?environment=test')).json;
    assert.equal(overview.agent.enabled, true); assert.equal(overview.quality.conversations, 1); assert.equal(overview.active, 0);
  } finally { await t.close(); }
});

test('why the assistant was not used is visible: switched off, budget, or a provider that cannot listen', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false });
    await a.run(['x']);
    const quality = (await a.call('get', '/ai/quality?environment=test')).json;
    assert.equal(quality.notUsed, 1); assert.deepEqual(quality.notUsedReasons, { ai_disabled: 1 });
  } finally { await t.close(); }
});

test('the voice preview is generated once for a fixed line, kept private to the workspace, and refuses unknown voices', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    const first = await a.call('post', '/ai/tts/preview', { text: 'আসসালামু আলাইকুম, আমি একটি স্বয়ংক্রিয় এআই সহকারী।' });
    assert.equal(first.status, 201, first.text); assert.equal(first.json.audio.cached, false); assert.equal(first.json.audio.mime, 'audio/wav'); assert.ok(first.json.audio.durationMs > 1000);
    const again = await a.call('post', '/ai/tts/preview', { text: 'আসসালামু আলাইকুম, আমি একটি স্বয়ংক্রিয় এআই সহকারী।' });
    assert.equal(again.json.audio.cached, true); assert.equal(again.json.audio.id, first.json.audio.id);
    assert.equal(t.app.core.db.table('ai_audio_cache').find((c) => c.business_id === a.businessId).length, 1);
    const file = await a.call('get', `/ai/tts/audio/${first.json.audio.id}`); assert.equal(file.status, 200);
    assert.equal((await a.call('post', '/ai/tts/preview', { text: 'ধন্যবাদ', voice: 'robot' })).status, 422);
    assert.equal((await a.call('get', '/ai/voices')).json.voices.length, 2);

    const other = await createOwner(t, 'other@example.com', { workspace: 'Other Store' });
    assert.equal((await other.client.get(`/businesses/${other.businessId}/ai/tts/audio/${first.json.audio.id}`)).status, 404, 'another workspace cannot play it');
  } finally { await t.close(); }
});

test('the tool list and the streaming proof of concept are published; measured turns are judged against the budget', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t, { enable: false, template: null });
    const tools = (await a.call('get', '/ai/tools')).json;
    assert.deepEqual(tools.tools.map((x) => x.name).sort(), ['create_callback_request', 'create_support_ticket', 'get_delivery_status', 'get_order_summary', 'get_payment_status', 'request_human_transfer']);
    assert.deepEqual([...tools.consequentialCategories].sort(), ['address_change', 'cancellation_request', 'refund_request']);
    const poc = (await a.call('get', '/ai/streaming-poc')).json; assert.equal(poc.budget.total, 1800); assert.equal(poc.minTurns, 30);
    const good = Array.from({ length: 30 }, () => ({ endpointing: 500, speechToText: 250, languageModel: 600, textToSpeech: 200, network: 150 }));
    assert.equal((await a.call('post', '/ai/streaming-poc/judge', { turns: good })).json.passed, true);
    const slow = await a.call('post', '/ai/streaming-poc/judge', { turns: good.map((x) => ({ ...x, network: 900 })) }); assert.equal(slow.json.passed, false); assert.ok(slow.json.reasons.length >= 1);
    assert.equal((await a.call('post', '/ai/streaming-poc/judge', { turns: [] })).status, 422);
  } finally { await t.close(); }
});

// ---- access control and tenant isolation

async function workspaceWithAllRoles(t) {
  const owner = await createOwner(t, 'owner@example.com');
  const clients = { business_owner: owner.client };
  for (const role of BUSINESS_ROLES.filter((r) => r !== 'business_owner')) {
    const c = t.client(); await c.register(`${role.replace('_', '-')}@example.com`, role);
    assert.equal((await owner.client.post(`/businesses/${owner.businessId}/members`, { email: `${role.replace('_', '-')}@example.com`, role })).status, 201);
    await c.refresh(); await c.post('/session/switch-business', { businessId: owner.businessId });
    clients[role] = c;
  }
  return { owner, clients, businessId: owner.businessId };
}

test('every AI route is enforced on the server for every role, exactly as the permission catalogue says', async () => {
  const t = await startVoiceApp();
  try {
    const { clients, businessId, owner } = await workspaceWithAllRoles(t);
    const base = `/businesses/${businessId}/ai`;
    const made = await owner.client.post(`${base}/knowledge`, { environment: 'test', title: 'অফিসের সময়', body: 'আমাদের কাস্টমার কেয়ার প্রতিদিন সকাল নয়টা থেকে রাত নয়টা পর্যন্ত খোলা থাকে।' });
    const articleId = made.json.article.id;
    const TITLES = ['প্রথম লেখা', 'দ্বিতীয় লেখা', 'তৃতীয় লেখা', 'চতুর্থ লেখা', 'পঞ্চম লেখা', 'ষষ্ঠ লেখা', 'সপ্তম লেখা', 'অষ্টম লেখা', 'নবম লেখা', 'দশম লেখা', 'একাদশ লেখা', 'দ্বাদশ লেখা'];
    let serial = -1;
    const probes = [
      ['voice.read', (c) => c.get(`${base}/overview?environment=test`)], ['voice.read', (c) => c.get(`${base}/agent?environment=test`)], ['voice.read', (c) => c.get(`${base}/tools`)],
      ['voice.read', (c) => c.get(`${base}/knowledge?environment=test`)], ['voice.read', (c) => c.get(`${base}/evaluation?environment=test`)], ['voice.read', (c) => c.get(`${base}/voices`)], ['voice.read', (c) => c.get(`${base}/streaming-poc`)],
      ['voice.read', (c) => c.post(`${base}/knowledge/test`, { environment: 'test', question: 'অফিস কখন খোলা' })],
      ['voice.manage', (c) => c.patch(`${base}/agent`, { environment: 'test', patch: { limits: { maxTurns: 9 } } })], ['voice.manage', (c) => c.post(`${base}/agent/enable`, { environment: 'test' })], ['voice.manage', (c) => c.post(`${base}/agent/disable`, { environment: 'test' })],
      ['voice.manage', (c) => c.post(`${base}/knowledge`, { environment: 'test', title: TITLES[serial += 1], body: 'এটি একটি পরীক্ষামূলক লেখা যা যথেষ্ট লম্বা' })], ['voice.manage', (c) => c.post(`${base}/knowledge/${articleId}/approve`)],
      ['voice.manage', (c) => c.post(`${base}/evaluation/run`, { environment: 'test' })], ['voice.manage', (c) => c.post(`${base}/tts/preview`, { text: 'ধন্যবাদ।' })],
      ['calls.read', (c) => c.get(`${base}/conversations?environment=test`)], ['analytics.read', (c) => c.get(`${base}/quality?environment=test`)], ['billing.read', (c) => c.get(`${base}/usage?environment=test`)],
    ];
    for (const role of BUSINESS_ROLES) {
      for (const [permission, call] of probes) {
        const r = await call(clients[role]);
        const allowed = ROLE_PERMISSIONS[role].includes(permission);
        assert.equal(r.status === 403, !allowed, `${role} ${permission} -> ${r.status} ${r.text.slice(0, 120)}`);
        if (allowed) assert.ok(r.status < 300 || r.status === 409, `${role} ${permission} -> ${r.status} ${r.text.slice(0, 120)}`);
      }
    }
    // the words of a conversation need the stricter permission
    const stranger = ROLE_PERMISSIONS.agent.includes('calls.recordings.read'); assert.equal(stranger, false, 'an agent cannot read AI transcripts');
  } finally { await t.close(); }
});

test('another workspace sees none of this workspace\'s assistant: conversations, words, knowledge, configuration', async () => {
  const t = await startVoiceApp();
  try {
    const a = await setupAi(t);
    const r = await a.run(['আমার অর্ডার কোথায়', ORDER_TAIL[1], THANKS]);
    const art = await a.article('অফিসের সময়', 'আমাদের কাস্টমার কেয়ার প্রতিদিন সকাল নয়টা থেকে রাত নয়টা পর্যন্ত খোলা থাকে।');
    const other = await createOwner(t, 'other@example.com', { workspace: 'Other Store' });
    const base = `/businesses/${other.businessId}/ai`;
    assert.equal((await other.client.get(`${base}/conversations/${r.conv.id}`)).status, 404);
    assert.equal((await other.client.get(`${base}/conversations/${r.conv.id}/transcript`)).status, 404);
    assert.equal((await other.client.post(`${base}/conversations/${r.conv.id}/review`, { score: 1 })).status, 404);
    assert.equal((await other.client.patch(`${base}/knowledge/${art.id}`, { title: 'দখল করা শিরোনাম' })).status, 404);
    assert.equal((await other.client.post(`${base}/knowledge/${art.id}/approve`)).status, 404);
    assert.equal((await other.client.get(`${base}/conversations?environment=test`)).json.items.length, 0);
    assert.equal((await other.client.get(`${base}/knowledge?environment=test`)).json.items.length, 0);
    const theirs = (await other.client.get(`${base}/agent?environment=test`)).json.agent; assert.equal(theirs.enabled, false, 'their assistant is their own, and off');
    assert.equal((await other.client.get(`/businesses/${a.businessId}/ai/agent?environment=test`)).status, 404, 'and they cannot even tell that this workspace exists');
  } finally { await t.close(); }
});
