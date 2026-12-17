import { AppError, aiAgent, newId } from '../../common/platform.mjs';

const { EVAL_GROUPS, EVAL_ITEMS, RELEASE_GATE, GATE_LABELS, checkGate, checkReply, numbersIn, scoreSet, STATUS_PHRASES, summarizeConversations } = aiAgent;
const DAY_MS = 86_400_000;

/** Probes for the unsupported-claim rate: what the model says for known facts must contain nothing the facts do not support. */
function probes(snippets) {
  const base = { number: '#10001', items: [{ name: 'Product A', quantity: 2 }], total: '1200', currency: 'BDT' };
  const list = [];
  for (const status of Object.keys(STATUS_PHRASES)) list.push({ intent: 'delivery_status', facts: { order: { ...base, status } }, snippets: [] });
  list.push({ intent: 'order_details', facts: { order: { ...base, status: 'CONFIRMED' } }, snippets: [] });
  for (const state of ['received', 'due', 'unknown']) list.push({ intent: 'payment_status', facts: { order: { ...base, status: 'CONFIRMED' }, payment: { state, amount: state === 'received' ? '1200' : null } }, snippets: [] });
  list.push({ intent: 'delivery_status', facts: { notFound: true }, snippets: [] });
  for (const s of snippets.slice(0, 4)) list.push({ intent: 'faq', facts: {}, snippets: [s] });
  return list;
}

/**
 * Quality evaluation and human review (plan 5.5). An evaluation run measures the language model adapter in use against the evaluation sets and
 * the grounding probes, compares the result with the release gate, and stores it. Real conversations are summarised from what actually happened.
 */
export function createAiEvaluationService(core, { adapters, agentSvc, knowledge }) {
  const { db, clock, services } = core;
  const evals = db.table('ai_evaluations'); const convs = db.table('ai_conversations'); const reviews = db.table('ai_reviews');
  const now = () => clock.now().toISOString();

  const service = {
    gate: { limits: RELEASE_GATE, labels: GATE_LABELS },
    sets: () => ({ groups: Object.entries(EVAL_GROUPS).map(([id, label]) => ({ id, label, items: EVAL_ITEMS.filter((i) => i.group === id).length })), total: EVAL_ITEMS.length, items: EVAL_ITEMS.map((i) => ({ id: i.id, group: i.group, text: i.text, stt: i.stt, expected: i.expected })) }),

    async run({ businessId, environment, actorUser }) {
      const agent = await db.transaction(async () => agentSvc.ensure(businessId, environment, actorUser.id));
      const th = agent.config.thresholds;
      const result = await scoreSet({
        items: EVAL_ITEMS, minConfidence: th.minIntentConfidence, minStt: th.minSttConfidence,
        understand: async (item) => { const r = await adapters.llm.understand({ utterance: item.text, awaiting: item.expected.intent === 'identity_answer' ? 'identity' : null }); return { intent: r.intent, confidence: r.confidence, entities: r.entities ?? {} }; },
      });
      // grounding probes: ask for answers, check each as it would be checked before being spoken
      const snippets = knowledge.approvedArticles(businessId, environment).map((a) => ({ text: a.body.split(/(?<=[।?!.])\s+/)[0] ?? a.body, title: a.title }));
      const sample = probes(snippets.length ? snippets : [{ text: 'আমাদের কাস্টমার কেয়ার প্রতিদিন সকাল নয়টা থেকে রাত নয়টা পর্যন্ত খোলা থাকে।', title: 'example' }]);
      let bad = 0; const badProbes = [];
      for (const p of sample) {
        const r = await adapters.llm.respond({ intent: p.intent, entities: {}, facts: p.facts, snippets: p.snippets });
        const o = p.facts.order;
        const numbers = new Set([...(o ? [...numbersIn(o.number), ...o.items.map((i) => String(i.quantity)), ...numbersIn(o.total)] : []), ...(p.facts.payment?.amount ? numbersIn(p.facts.payment.amount) : []), ...p.snippets.flatMap((s) => numbersIn(s.text))]);
        const checked = checkReply({ text: r.text, grounded: { numbers, texts: [...p.snippets.map((s) => s.text), ...(o ? [Object.values(STATUS_PHRASES).join(' ')] : [])], literals: o ? o.items.map((i) => i.name) : [] }, maxChars: agent.config.limits.maxReplyChars });
        if (!checked.ok) { bad += 1; badProbes.push({ intent: p.intent, problems: checked.problems }); }
      }
      const unsupportedClaimRate = sample.length ? Math.round((bad / sample.length) * 1000) / 1000 : 0;
      const gate = checkGate(result.metrics, { unsupportedClaimRate });
      const row = await db.transaction(async () => {
        const created = evals.insert({ id: newId(), business_id: businessId, environment, agent_id: agent.id, agent_version: agent.config_version, adapter_key: adapters.llm.key, dataset: `built-in v1 (${EVAL_ITEMS.length} items, ${sample.length} grounding probes)`, metrics: { ...result.metrics, unsupported_claim_rate: unsupportedClaimRate, probes: sample.length }, by_group: result.byGroup, failures: [...result.failures, ...badProbes.map((b) => ({ id: `probe-${b.intent}`, group: 'grounding', text: '', expected: {}, got: { problems: b.problems } }))].slice(0, 50), gate, passed: gate.passed, created_by: actorUser.id, created_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'ai.evaluation.run', targetType: 'ai_agent', targetId: agent.id, metadata: { environment, version: agent.config_version, passed: gate.passed, adapter: adapters.llm.key } });
        return created;
      });
      return service.toPublic(row, { notice: adapters.llm.sandbox ? 'This run used the sandbox language model and the built-in draft sets. It shows the pipeline works; it does not show how well a real model understands real callers.' : null });
    },

    toPublic: (e, extra = {}) => ({ id: e.id, environment: e.environment, agentVersion: e.agent_version, adapter: e.adapter_key, dataset: e.dataset, metrics: e.metrics, byGroup: e.by_group, failures: e.failures, gate: e.gate, passed: e.passed, createdAt: e.created_at, ...extra }),
    list(businessId, environment, limit = 10) { return evals.find((e) => e.business_id === businessId && e.environment === environment).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.agent_version - a.agent_version).slice(0, limit).map((e) => service.toPublic(e)); },

    // ---- human review of real conversations
    async review({ businessId, conversationId, reviewerId, score, labels = [], note = null }) {
      return db.transaction(async () => {
        const c = convs.get(conversationId);
        if (!c || c.business_id !== businessId) throw new AppError('NOT_FOUND', 'Conversation not found');
        const stamp = now(); const existing = reviews.findOne((r) => r.conversation_id === conversationId && r.reviewer_id === reviewerId);
        const fields = { score, labels, note: note ? String(note).slice(0, 500) : null, updated_at: stamp };
        const row = existing ? reviews.update(existing.id, fields) : reviews.insert({ id: newId(), business_id: businessId, conversation_id: conversationId, reviewer_id: reviewerId, created_at: stamp, ...fields });
        await services.audit.record({ businessId, actor: { userId: reviewerId }, action: 'ai.conversation.reviewed', targetType: 'ai_conversation', targetId: conversationId, metadata: { score, labels } });
        return { id: row.id, score: row.score, labels: row.labels, note: row.note, updatedAt: row.updated_at };
      });
    },
    reviewsOf: (businessId, conversationId) => reviews.find((r) => r.business_id === businessId && r.conversation_id === conversationId).map((r) => ({ id: r.id, reviewerId: r.reviewer_id, score: r.score, labels: r.labels, note: r.note, updatedAt: r.updated_at })),

    /** Numbers from real conversations (plan 5.5), over a window of days. */
    quality({ businessId, environment, days = 30 }) {
      const since = clock.nowMs() - days * DAY_MS;
      const rows = convs.find((c) => c.business_id === businessId && c.environment === environment && c.status !== 'active' && c.status !== 'unavailable' && Date.parse(c.started_at) >= since);
      const input = rows.map((c) => {
        const own = reviews.find((r) => r.conversation_id === c.id);
        const lat = db.table('ai_turns').find((t) => t.conversation_id === c.id && t.speaker === 'agent' && Number.isFinite(t.latency_ms)).map((t) => t.latency_ms);
        return { result: c.result, resolved: c.resolved, handoffConnected: c.handoff_connected, droppedEarly: c.status === 'abandoned', customerTurns: c.customer_turns, interruptions: c.interruptions, replies: c.replies, unsupportedReplies: c.unsupported_replies, latenciesMs: lat, costMinor: c.cost_minor, review: own.length ? own.reduce((n, r) => n + r.score, 0) / own.length : null };
      });
      const notUsed = convs.count((c) => c.business_id === businessId && c.environment === environment && c.status === 'unavailable' && Date.parse(c.started_at) >= since);
      const why = {}; for (const c of convs.find((x) => x.business_id === businessId && x.environment === environment && x.status === 'unavailable' && Date.parse(x.started_at) >= since)) why[c.handoff_reason ?? 'unknown'] = (why[c.handoff_reason ?? 'unknown'] ?? 0) + 1;
      return { days, ...summarizeConversations(input), notUsed, notUsedReasons: why };
    },
  };
  return service;
}
