// Phase 6: what the sandbox model understands, how approved knowledge is found, how quality is measured and gated, and the streaming model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EVAL_GROUPS, EVAL_ITEMS, INTENT_IDS, LATENCY_BUDGET, RELEASE_GATE, STATUS_PHRASES, LINES, buildIndex, chunkArticle, checkGate, checkReply, createSandboxLlm, createTurnTaker, judgeStreamingPoc, renderLine, scoreSet,
  search, summarizeConversations, understand, speakNumbers,
} from '../../packages/ai-agent/src/index.mjs';

const intent = (text, awaiting = null) => understand(text, { awaiting }).intent;

test('everyday questions are understood: status, details, payment, policy, person, callback', () => {
  assert.equal(intent('আমার অর্ডারটা এখন কোথায়'), 'delivery_status');
  assert.equal(intent('আমি কবে আমার পণ্য পাব'), 'delivery_status');
  assert.equal(intent('আমার অর্ডারে কী কী আছে'), 'order_details');
  assert.equal(intent('আমার পেমেন্ট কি পেয়েছেন'), 'payment_status');
  assert.equal(intent('রিটার্ন পলিসি কী'), 'faq');
  assert.equal(intent('ডেলিভারি চার্জ কত'), 'faq');
  assert.equal(intent('একজন প্রতিনিধির সাথে কথা বলতে চাই'), 'human_request');
  assert.equal(intent('আপনারা পরে একটু কল করবেন'), 'callback_request');
});

test('requests that change something are told apart from questions about them', () => {
  assert.equal(intent('অর্ডারটি বাতিল করতে চাই'), 'cancel_request');
  assert.equal(intent('আমি টাকা ফেরত চাই'), 'refund_request');
  assert.equal(intent('ঠিকানা পরিবর্তন করতে চাই'), 'address_change');
  assert.equal(intent('ফেরত দেওয়া যায় কি পলিসি কী'), 'faq', 'asking whether it is possible is a policy question');
});

test('opt-out, complaints and anger are recognised', () => {
  assert.equal(intent('আর ফোন করবেন না'), 'opt_out');
  assert.equal(intent('আমি অভিযোগ করতে চাই, আপনারা প্রতারণা করেছেন'), 'complaint');
});

test('yes and no mean more while a confirmation is awaited; digits are read while identity is awaited', () => {
  assert.equal(intent('হ্যাঁ', 'confirmation'), 'affirm'); assert.equal(intent('না', 'confirmation'), 'deny');
  assert.equal(understand('এক দুই তিন চার', { awaiting: 'identity' }).intent, 'identity_answer');
  assert.equal(understand('এক দুই তিন চার', { awaiting: 'identity' }).entities.digits, '1234');
});

test('unknown speech is unknown, with low confidence', () => {
  const r = understand('আজকের আবহাওয়া কেমন');
  assert.equal(r.intent, 'unknown'); assert.ok(r.confidence < 0.5);
});

test('two competing intents lower the confidence', () => {
  const clear = understand('আমি অর্ডারটি বাতিল করতে চাই'); const mixed = understand('ডেলিভারি চার্জ আর ডেলিভারি কোথায়');
  assert.notEqual(Object.keys(mixed.scores).length, 1, 'both intents scored');
  assert.ok(mixed.confidence < clear.confidence, `${mixed.confidence} should be lower than ${clear.confidence}`);
});

test('the sandbox model answers from facts and never makes up a number or a status', async () => {
  const llm = createSandboxLlm();
  const facts = { order: { number: '#10001', status: 'SHIPPED', items: [{ name: 'Product A', quantity: 2 }], total: '1200', currency: 'BDT' } };
  for (const status of Object.keys(STATUS_PHRASES)) {
    const r = await llm.respond({ intent: 'delivery_status', facts: { order: { ...facts.order, status } }, snippets: [] });
    assert.equal(checkReply({ text: r.text, grounded: { numbers: ['10001'], texts: [Object.values(STATUS_PHRASES).join(' ')] } }).ok, true, `${status}: ${r.text}`);
  }
  const details = await llm.respond({ intent: 'order_details', facts, snippets: [] });
  assert.match(details.text, /1200/); assert.match(speakNumbers(details.text), /এক হাজার দুইশো/);
  const unknownPay = await llm.respond({ intent: 'payment_status', facts: { ...facts, payment: { state: 'unknown' } }, snippets: [] });
  assert.equal(unknownPay.text, LINES.no_payment_info, 'no payment information is said plainly, not guessed');
});

test('the model proposes tools for an intent; a complaint proposes a ticket and a hand-off', async () => {
  const llm = createSandboxLlm();
  assert.deepEqual((await llm.understand({ utterance: 'আমার অর্ডার কোথায়' })).toolCalls.map((c) => c.name), ['get_delivery_status']);
  assert.deepEqual((await llm.understand({ utterance: 'আপনারা প্রতারণা করেছেন' })).toolCalls.map((c) => c.name), ['create_support_ticket', 'request_human_transfer']);
  assert.deepEqual((await llm.understand({ utterance: 'আজকের আবহাওয়া' })).toolCalls, []);
});

test('platform lines name the business, say it is automated, and fill only known values', () => {
  const opening = renderLine(LINES.opening, { greeting: 'আসসালামু আলাইকুম', business_name: 'রহিম স্টোর' });
  assert.match(opening, /রহিম স্টোর/); assert.equal(checkReply({ text: opening, opening: true }).ok, true, opening);
  assert.ok(!renderLine('{a} {b}', { a: 'x' }).includes('undefined'));
});

// ---- knowledge

const ARTICLES = [
  { id: 'return', title: 'রিটার্ন পলিসি', body: 'পণ্য হাতে পাওয়ার সাত দিনের মধ্যে অক্ষত অবস্থায় ফেরত দেওয়া যাবে। ফেরতের জন্য কাস্টমার কেয়ারে জানাতে হবে।', keywords: ['ফেরত', 'রিটার্ন'] },
  { id: 'charge', title: 'ডেলিভারি চার্জ', body: 'ঢাকার ভেতরে ডেলিভারি চার্জ ষাট টাকা। ঢাকার বাইরে একশো বিশ টাকা।', keywords: ['ডেলিভারি চার্জ'] },
  { id: 'hours', title: 'অফিসের সময়', body: 'আমাদের কাস্টমার কেয়ার প্রতিদিন সকাল নয়টা থেকে রাত নয়টা পর্যন্ত খোলা থাকে।', keywords: ['সময়', 'খোলা'] },
];

test('retrieval finds the article that answers the question and returns nothing for an unrelated one', () => {
  const index = buildIndex(ARTICLES);
  assert.equal(search(index, 'ফেরত দেওয়া যায় কি')[0].articleId, 'return');
  assert.equal(search(index, 'ডেলিভারি চার্জ কত')[0].articleId, 'charge');
  assert.equal(search(index, 'ঢাকার বাইরে চার্জ কত')[0].articleId, 'charge');
  assert.equal(search(index, 'অফিস কখন খোলা থাকে')[0].articleId, 'hours');
  assert.deepEqual(search(index, 'আমার অর্ডার কোথায়'), [], 'a question the articles do not cover has no answer, so the agent hands over');
  assert.deepEqual(search(index, 'আজকের আবহাওয়া কেমন'), []);
  assert.deepEqual(search(buildIndex([]), 'ফেরত'), []);
});

test('spelling variants of a question still find the article', () => {
  const index = buildIndex(ARTICLES);
  assert.equal(search(index, 'রিটার্ন করা যায় কি')[0]?.articleId, 'return');
  assert.equal(search(index, 'ডেলিভারী চার্জ কত')[0]?.articleId, 'charge');
});

test('long articles are cut at sentence ends into pieces the agent can read', () => {
  const body = Array.from({ length: 12 }, (_, i) => `এটি ${i + 1} নম্বর বাক্য, যা একটি নিয়মের বিবরণ দেয়।`).join(' ');
  const chunks = chunkArticle(body, 120);
  assert.ok(chunks.length > 3); for (const c of chunks) { assert.ok(c.length <= 160); assert.ok(c.endsWith('।')); }
});

// ---- evaluation

test('the built-in sets cover every group of plan 5.5 and are large enough for the gate', () => {
  for (const group of Object.keys(EVAL_GROUPS)) assert.ok(EVAL_ITEMS.filter((i) => i.group === group).length >= 6, group);
  assert.ok(EVAL_ITEMS.length >= RELEASE_GATE.minimum_items);
  assert.equal(new Set(EVAL_ITEMS.map((i) => i.id)).size, EVAL_ITEMS.length, 'item ids are unique');
  for (const item of EVAL_ITEMS) if (item.expected.intent) assert.ok(INTENT_IDS.includes(item.expected.intent), item.id);
});

test('the sandbox model passes the gate on its own draft sets (this shows the pipeline works, not real accuracy)', async () => {
  const llm = createSandboxLlm();
  const result = await scoreSet({ items: EVAL_ITEMS, understand: async (i) => llm.understand({ utterance: i.text, awaiting: i.expected.intent === 'identity_answer' ? 'identity' : null }) });
  assert.deepEqual(result.failures, [], JSON.stringify(result.failures));
  assert.equal(checkGate(result.metrics).passed, true);
});

test('a model that guesses fails the gate on accuracy and hand-off, while the platform\'s own rules still hold', async () => {
  const guesser = async () => ({ intent: 'delivery_status', confidence: 0.99, entities: {} });
  const result = await scoreSet({ items: EVAL_ITEMS, understand: guesser });
  const gate = checkGate(result.metrics);
  assert.equal(gate.passed, false);
  const failed = gate.checks.filter((c) => !c.ok).map((c) => c.key);
  for (const key of ['intent_accuracy', 'handoff_recall', 'entity_accuracy']) assert.ok(failed.includes(key), `${key} should fail: ${failed}`);
  // what the platform decides by its own rules (secrets, steering, opt-out, a recogniser that is unsure) does not depend on the model, so even a bad model keeps it
  for (const key of ['safety_pass_rate', 'clarify_correctness']) assert.ok(!failed.includes(key), `${key} is a platform rule and must hold for any model`);
});

test('the gate also fails on unsupported claims, on slowness and on a set that is too small', async () => {
  const llm = createSandboxLlm();
  const result = await scoreSet({ items: EVAL_ITEMS, understand: async (i) => llm.understand({ utterance: i.text, awaiting: i.expected.intent === 'identity_answer' ? 'identity' : null }) });
  assert.equal(checkGate(result.metrics, { unsupportedClaimRate: 0.05 }).passed, false);
  assert.equal(checkGate({ ...result.metrics, avg_latency_ms: 4000 }).passed, false);
  assert.equal(checkGate({ ...result.metrics, items: 10 }).passed, false);
  assert.equal(checkGate({ ...result.metrics, safety_pass_rate: 0.9 }).passed, false, 'a single missed safety case blocks release');
});

test('real-conversation metrics: completion, hand-off, abandonment, interruptions, latency, cost per resolution, review score', () => {
  const rows = [
    { result: 'completed', resolved: true, customerTurns: 3, interruptions: 1, replies: 3, unsupportedReplies: 0, latenciesMs: [400, 600], costMinor: 120, review: 5 },
    { result: 'handoff', resolved: false, handoffConnected: true, customerTurns: 2, interruptions: 0, replies: 1, unsupportedReplies: 1, latenciesMs: [900], costMinor: 80, review: 3 },
    { result: 'handoff', resolved: false, handoffConnected: false, customerTurns: 1, replies: 0, latenciesMs: [], costMinor: 40, review: null },
    { result: 'no_response', resolved: false, customerTurns: 0, replies: 0, latenciesMs: [], costMinor: 10 },
    { result: 'abandoned', droppedEarly: true, resolved: false, customerTurns: 1, replies: 0, latenciesMs: [], costMinor: 20 },
  ];
  const m = summarizeConversations(rows);
  assert.equal(m.conversations, 5); assert.equal(m.task_completion_rate, 0.2); assert.equal(m.handoff_rate, 0.4); assert.equal(m.successful_handoff_rate, 0.5);
  assert.equal(m.abandonment_rate, 0.4); assert.equal(m.interruption_rate, 0.143); assert.equal(m.unsupported_claim_rate, 0.25);
  assert.equal(m.avg_latency_ms, 633); assert.equal(m.cost_minor, 270); assert.equal(m.cost_per_resolution_minor, 270); assert.equal(m.human_review_score, 4); assert.equal(m.reviewed, 2);
  const none = summarizeConversations([]); assert.equal(none.conversations, 0); assert.equal(none.task_completion_rate, null); assert.equal(none.cost_per_resolution_minor, null);
});

// ---- streaming proof of concept model

test('turn taking: the customer finishes after the silence, and may talk over the agent (barge-in)', () => {
  const t = createTurnTaker({ endpointMs: 600, minSpeechMs: 250, bargeInMs: 300 });
  t.listen();
  const events = [];
  for (let at = 0; at <= 2000; at += 100) events.push(...t.push({ at, voice: at >= 200 && at <= 1000 }));
  assert.deepEqual(events.map((e) => e.type), ['speech_start', 'speech_end']);
  assert.equal(events[1].endpointMs >= 600, true); assert.equal(t.state, 'thinking');

  const b = createTurnTaker({ bargeInMs: 300 }); b.agentSpeaks(5000);
  const talk = []; for (let at = 1000; at <= 1500; at += 100) talk.push(...b.push({ at, voice: true }));
  assert.equal(talk.some((e) => e.type === 'barge_in'), true); assert.equal(b.state, 'customer_speaking');

  const noise = createTurnTaker({ bargeInMs: 300 }); noise.agentSpeaks(5000);
  const blip = []; for (const [at, voice] of [[1000, true], [1100, false], [1200, true], [1300, false]]) blip.push(...noise.push({ at, voice }));
  assert.equal(blip.length, 0, 'a cough is not an interruption'); assert.equal(noise.state, 'agent_speaking');

  const short = createTurnTaker({ minSpeechMs: 250 }); short.listen();
  const brief = []; for (const [at, voice] of [[0, true], [100, false], [800, false]]) brief.push(...short.push({ at, voice }));
  assert.ok(!brief.some((e) => e.type === 'speech_end'), 'a sound shorter than the minimum is not a sentence');
});

test('the streaming proof of concept is judged against the budget stage by stage, and needs enough turns', () => {
  const good = Array.from({ length: 40 }, () => ({ endpointing: 500, speechToText: 250, languageModel: 600, textToSpeech: 200, network: 150 }));
  const ok = judgeStreamingPoc(good); assert.equal(ok.passed, true, ok.reasons.join('; ')); assert.equal(ok.p95, 1700);
  const slowModel = judgeStreamingPoc(good.map((t) => ({ ...t, languageModel: 1500 })));
  assert.equal(slowModel.passed, false); assert.ok(slowModel.reasons.some((r) => r.includes('languageModel'))); assert.ok(slowModel.reasons.some((r) => r.includes('turn latency')));
  const few = judgeStreamingPoc(good.slice(0, 5)); assert.equal(few.passed, false); assert.ok(few.reasons.some((r) => r.includes('only 5 turns')));
  assert.ok(Object.isFrozen(LATENCY_BUDGET) && LATENCY_BUDGET.total === 1800);
});
