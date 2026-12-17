import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  WORKFLOW_TEMPLATES, advance, autoLayout, checkTemplateText, describeRule, emptyDefinition, evaluateRule, explore, initialState, renderText, sampleValues, semanticHash, simulate, validateDefinition, validateRule,
} from '../../packages/workflow-engine/src/index.mjs';

const N = (id, type, config = {}) => ({ id, type, label: id, config, position: { x: 0, y: 0 } });
const E = (from, handle, to) => ({ from, handle, to });
const def = (nodes, edges) => ({ schemaVersion: 1, settings: {}, nodes, edges });
const codes = (d) => validateDefinition(d).issues.map((i) => i.code);
const trig = N('start', 'trigger', { trigger: 'api_event', eventType: 'order.created' });

describe('conditions', () => {
  test('evaluates groups, negation and numeric ranges', () => {
    const values = { 'order.total': 1200, 'order.item_names': ['Red Shirt', 'Cap'], 'customer.language': 'bn', 'customer.segment': ['seg1'] };
    assert.equal(evaluateRule({ all: [{ field: 'order.total', op: 'between', value: [1000, 2000] }, { field: 'customer.language', op: 'eq', value: 'bn' }] }, values), true);
    assert.equal(evaluateRule({ any: [{ field: 'order.total', op: 'lt', value: 100 }, { field: 'order.item_names', op: 'contains', value: 'shirt' }] }, values), true);
    assert.equal(evaluateRule({ not: { field: 'customer.segment', op: 'in_segment', value: 'seg1' } }, values), false);
    assert.equal(evaluateRule({ field: 'customer.segment', op: 'not_in_segment', value: 'other' }, values), true);
  });
  test('an unknown value makes a positive test false and a negative test true', () => {
    assert.equal(evaluateRule({ field: 'previous_call.outcome', op: 'eq', value: 'confirmed' }, {}), false);
    assert.equal(evaluateRule({ field: 'previous_call.outcome', op: 'ne', value: 'confirmed' }, {}), true);
    assert.equal(evaluateRule({ field: 'previous_call.outcome', op: 'exists' }, {}), false);
  });
  test('rejects unknown fields, mismatched operators, bad values and over-deep rules', () => {
    assert.equal(validateRule({ field: 'nope', op: 'eq', value: 1 }).length, 1);
    assert.match(validateRule({ field: 'order.total', op: 'contains', value: 'x' })[0].message, /cannot be used/);
    assert.equal(validateRule({ field: 'order.total', op: 'between', value: [5, 1] }).length, 1);
    assert.equal(validateRule({ field: 'order.status', op: 'eq', value: 'NOPE' }).length, 1);
    assert.equal(validateRule({ field: 'event.custom_value', op: 'eq', value: 'x' }).length, 0);
    let deep = { field: 'order.total', op: 'gt', value: 1 };
    for (let i = 0; i < 5; i += 1) deep = { not: deep };
    assert.match(validateRule(deep)[0].message, /deeper/);
  });
  test('describes a rule in plain English', () => {
    assert.equal(describeRule({ all: [{ field: 'order.total', op: 'gte', value: 1000 }, { field: 'customer.language', op: 'eq', value: 'bn' }] }), 'order value is at least 1000 and customer language is bn');
  });
});

describe('text variables', () => {
  test('flags unknown variables and stray braces and renders missing values as empty', () => {
    assert.deepEqual(checkTemplateText('hello {customer_name}'), []);
    assert.equal(checkTemplateText('hello {nope}').length, 1);
    assert.equal(checkTemplateText('hello {customer_name').length, 1);
    assert.deepEqual(renderText('a {customer_name} b {due_date}', { customer_name: 'রহিম' }), { text: 'a রহিম b', missing: ['due_date'] });
  });
});

describe('definition validation', () => {
  test('an empty workflow needs an end and an exit', () => { assert.deepEqual(codes(emptyDefinition()), ['no_end', 'exit_missing']); });
  test('the template library validates cleanly and is fully explorable', async () => {
    assert.equal(WORKFLOW_TEMPLATES.length, 11, 'ten use cases of plan section 3, and since Phase 6 one with the AI assistant');
    for (const t of WORKFLOW_TEMPLATES) {
      const d = t.build(); const v = validateDefinition(d);
      assert.equal(v.ok, true, `${t.key}: ${JSON.stringify(v.issues)}`);
      const x = await explore({ definition: d });
      assert.equal(x.failureCount, 0, `${t.key} has failing paths`); assert.equal(x.truncated, false); assert.equal(x.unvisited.length, 0, `${t.key} has unvisited boxes`);
    }
  });
  test('catches a missing trigger, duplicate ids, unknown types and unavailable boxes', () => {
    assert.ok(codes(def([N('a', 'end', { outcome: 'x' })], [])).includes('trigger_count'));
    assert.ok(codes(def([trig, trig], [])).includes('node_duplicate'));
    assert.ok(codes(def([trig, N('x', 'banana')], [])).includes('node_type'));
    // the AI conversation box was reserved until Phase 6; it is a normal box now
    assert.ok(!codes(def([trig, N('ai', 'ai_conversation'), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'e')])).includes('node_unavailable'));
    // the inbound webhook trigger became available in Phase 8 part 2: it needs an event name, and a connector id must look like one
    const inbound = (config) => codes(def([N('start', 'trigger', { trigger: 'inbound_webhook', ...config }), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'e')]));
    assert.ok(!inbound({}).includes('trigger_unavailable'));
    assert.ok(inbound({}).includes('event_name'));
    assert.ok(inbound({ eventName: 'orders/create', connectorId: 'nope' }).includes('connector'));
    assert.ok(!inbound({ eventName: 'orders/create' }).includes('event_name'));
  });
  test('catches loops, unreachable boxes, bad exits and connections into the trigger', () => {
    const w = (id) => N(id, 'wait', { mode: 'delay', minutes: 1 });
    assert.ok(codes(def([trig, w('a'), w('b'), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'a'), E('a', 'next', 'b'), E('b', 'next', 'a')])).includes('cycle'));
    assert.ok(codes(def([trig, N('e', 'end', { outcome: 'x' }), w('orphan')], [E('start', 'next', 'e'), E('orphan', 'next', 'e')])).includes('unreachable'));
    assert.ok(codes(def([trig, w('a'), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'a'), E('a', 'next', 'e'), E('e', 'next', 'a')])).includes('edge_handle'));
    assert.ok(codes(def([trig, w('a'), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'a'), E('a', 'next', 'start'), E('a', 'next', 'e')])).includes('edge_into_trigger'));
  });
  test('keeps call boxes inside calls and outer boxes outside', () => {
    const d1 = def([trig, N('p', 'voice_prompt', { text: '{business_name}' }), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'p'), E('p', 'next', 'e')]);
    assert.ok(codes(d1).includes('edge_scope'));
    const d2 = def([trig, N('dial', 'place_call'), N('w', 'wait', { mode: 'delay', minutes: 1 }), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'dial'), E('dial', 'answered', 'w'), E('w', 'next', 'e')]);
    assert.ok(codes(d2).includes('edge_scope'));
  });
  test('requires every call to name the business first', () => {
    const base = (text) => def([trig, N('dial', 'place_call'), N('p', 'voice_prompt', { text }), N('h', 'end_call', { goodbye: '' }), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'dial'), E('dial', 'answered', 'p'), E('p', 'next', 'h'), E('h', 'next', 'e')]);
    assert.ok(codes(base('ধন্যবাদ')).includes('call_identity'));
    assert.ok(!codes(base('আমরা {business_name} থেকে কল করছি')).includes('call_identity'));
  });
  test('only the customer can confirm, cancel or opt out, so those boxes need a key press before them', () => {
    const d = def([trig, N('u', 'update_order', { action: 'confirm' }), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'u'), E('u', 'done', 'e')]);
    assert.ok(codes(d).includes('needs_key'));
    const d2 = def([trig, N('u', 'update_customer', { action: 'opt_out' }), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'u'), E('u', 'next', 'e')]);
    assert.ok(codes(d2).includes('needs_key'));
  });
  test('retry must target an earlier call and stays within limits', () => {
    const d = def([trig, N('dial', 'place_call'), N('r', 'retry', { target: 'nope', maxRetries: 9, gapMinutes: 5 }), N('e', 'end', { outcome: 'x' })], [E('start', 'next', 'dial'), E('dial', 'no_answer', 'r'), E('r', 'exhausted', 'e')]);
    const c = codes(d); assert.ok(c.includes('retry_target')); assert.ok(c.includes('retry'));
  });
  test('checks keys, text variables, timing and caps', () => {
    const d = def([trig, N('dial', 'place_call'), N('m', 'dtmf_input', { prompt: '{business_name} {oops}', keys: [{ digit: '1' }, { digit: '1' }], maxRepeats: 5, timeoutSeconds: 1 }), N('e', 'end', { outcome: 'Bad Outcome' })], [E('start', 'next', 'dial'), E('dial', 'answered', 'm')]);
    const c = codes(d); for (const code of ['text_variable', 'keys', 'repeats', 'timeout', 'outcome']) assert.ok(c.includes(code), code);
    const many = def([trig, ...Array.from({ length: 61 }, (_, i) => N(`n${i}`, 'wait', { mode: 'delay', minutes: 1 }))], []);
    assert.ok(codes(many).includes('too_many_nodes'));
  });
  test('the semantic hash ignores positions and labels but notices real changes', () => {
    const a = WORKFLOW_TEMPLATES[0].build(); const b = structuredClone(a);
    b.nodes[0].position = { x: 999, y: 999 }; b.nodes[0].label = 'Renamed';
    assert.equal(semanticHash(a), semanticHash(b));
    b.nodes.find((n) => n.id === 'hold').config.minutes = 61;
    assert.notEqual(semanticHash(a), semanticHash(b));
  });
  test('auto layout places every box on a grid without overlap', () => {
    const d = autoLayout(WORKFLOW_TEMPLATES[0].build()); const seen = new Set();
    for (const n of d.nodes) { const k = `${n.position.x},${n.position.y}`; assert.ok(!seen.has(k), `overlap at ${k}`); seen.add(k); }
  });
});

describe('interpreter', () => {
  const effects = (over = {}) => ({
    resolve: async (fields) => Object.fromEntries(fields.map((f) => [f, sampleValues()[f] ?? null])), computeWait: async (config, now) => now + (config.minutes ?? 0) * 60_000,
    placeCall: async () => ({ status: 'placed' }), sendMessage: async () => ({ handle: 'sent' }), updateOrder: async () => ({ handle: 'done' }), perform: async () => ({ detail: null }), ...over,
  });
  const retryFlow = () => def([trig, N('dial', 'place_call'), N('r', 'retry', { target: 'dial', maxRetries: 2, gapMinutes: 30, busyGapMinutes: 10 }), N('p', 'voice_prompt', { text: '{business_name}' }), N('h', 'end_call', { goodbye: '' }), N('e', 'end', { outcome: 'done' }), N('u', 'end', { outcome: 'gave_up' })],
    [E('start', 'next', 'dial'), E('dial', 'answered', 'p'), E('dial', 'busy', 'r'), E('dial', 'no_answer', 'r'), E('p', 'next', 'h'), E('h', 'next', 'e'), E('r', 'exhausted', 'u')]);

  test('waits for a delay and resumes only once it is due', async () => {
    const d = def([trig, N('w', 'wait', { mode: 'delay', minutes: 60 }), N('e', 'end', { outcome: 'ok' })], [E('start', 'next', 'w'), E('w', 'next', 'e')]);
    const t0 = 1_000_000; let r = await advance({ definition: d, state: initialState(), effects: effects(), nowMs: t0 });
    assert.equal(r.status, 'waiting'); assert.equal(r.waitUntilMs, t0 + 3_600_000);
    const early = await advance({ definition: d, state: r.state, input: { type: 'timer' }, effects: effects(), nowMs: t0 + 10 });
    assert.equal(early.status, 'waiting'); assert.equal(early.ignored, true);
    r = await advance({ definition: d, state: r.state, input: { type: 'timer' }, effects: effects(), nowMs: t0 + 3_600_000 });
    assert.equal(r.status, 'completed'); assert.equal(r.state.outcome, 'ok');
  });
  test('retries a busy call after the busy gap, then gives up when retries run out', async () => {
    const d = retryFlow(); const t0 = 0; let r = await advance({ definition: d, state: initialState(), effects: effects(), nowMs: t0 });
    assert.equal(r.status, 'calling');
    r = await advance({ definition: d, state: r.state, input: { type: 'call_ended', result: 'busy' }, effects: effects(), nowMs: t0 });
    assert.equal(r.status, 'waiting'); assert.equal(r.waitUntilMs, 10 * 60_000);
    r = await advance({ definition: d, state: r.state, input: { type: 'timer' }, effects: effects(), nowMs: 10 * 60_000 }); assert.equal(r.status, 'calling');
    r = await advance({ definition: d, state: r.state, input: { type: 'call_ended', result: 'no_answer' }, effects: effects(), nowMs: 10 * 60_000 });
    assert.equal(r.waitUntilMs, 10 * 60_000 + 30 * 60_000);
    r = await advance({ definition: d, state: r.state, input: { type: 'timer' }, effects: effects(), nowMs: 40 * 60_000 }); assert.equal(r.status, 'calling');
    r = await advance({ definition: d, state: r.state, input: { type: 'call_ended', result: 'no_answer' }, effects: effects(), nowMs: 40 * 60_000 });
    assert.equal(r.status, 'completed'); assert.equal(r.state.outcome, 'gave_up'); assert.equal(r.state.calls, 3);
  });
  test('a blocked call takes the blocked exit, which ends with the blocked outcome when left open', async () => {
    const r = await advance({ definition: retryFlow(), state: initialState(), effects: effects({ placeCall: async () => ({ status: 'blocked', reason: 'quiet_hours' }) }), nowMs: 0 });
    assert.equal(r.status, 'completed'); assert.equal(r.state.outcome, 'blocked');
  });
  test('an effect that throws fails the run with a readable code instead of crashing', async () => {
    const d = def([trig, N('t', 'create_ticket', { title: 'x' }), N('e', 'end', { outcome: 'ok' })], [E('start', 'next', 't'), E('t', 'next', 'e')]);
    const r = await advance({ definition: d, state: initialState(), effects: effects({ perform: async () => { throw new Error('boom'); } }), nowMs: 0 });
    assert.equal(r.status, 'failed'); assert.equal(r.error, 'effect_error');
  });
  test('stops a run that exceeds the step limit', async () => {
    const waits = Array.from({ length: 12 }, (_, i) => N(`w${i}`, 'wait', { mode: 'delay', minutes: 0 }));
    const d = def([trig, ...waits, N('e', 'end', { outcome: 'ok' })], [E('start', 'next', 'w0'), ...waits.slice(0, -1).map((w, i) => E(w.id, 'next', `w${i + 1}`)), E('w11', 'next', 'e')]);
    d.settings.maxSteps = 8; const r = await advance({ definition: d, state: initialState(), effects: effects(), nowMs: 0 });
    assert.equal(r.status, 'failed'); assert.equal(r.error, 'step_limit');
  });
  test('repeats the question once on a wrong key, then follows the no-valid-key exit', async () => {
    const d = WORKFLOW_TEMPLATES[0].build(); let r = await advance({ definition: d, state: { ...initialState(), nodeId: 'dial' }, effects: effects(), nowMs: 0 });
    r = await advance({ definition: d, state: r.state, input: { type: 'call_answered' }, effects: effects(), nowMs: 0 });
    assert.equal(r.status, 'in_call'); assert.deepEqual(r.plan.map((p) => p.type), ['say', 'collect']);
    r = await advance({ definition: d, state: r.state, input: { type: 'dtmf', digits: '7' }, effects: effects(), nowMs: 0 });
    assert.deepEqual(r.plan.map((p) => p.system ?? p.type), ['invalid_input', 'collect']);
    r = await advance({ definition: d, state: r.state, input: { type: 'dtmf', digits: '7' }, effects: effects(), nowMs: 0 });
    assert.equal(r.status, 'in_call'); assert.deepEqual(r.plan.map((p) => p.type), ['say', 'hangup']);
    r = await advance({ definition: d, state: r.state, input: { type: 'call_ended', result: 'completed' }, effects: effects(), nowMs: 0 });
    assert.equal(r.state.outcome, 'no_response');
  });
  test('a customer who hangs up mid-question takes the dropped exit', async () => {
    const d = WORKFLOW_TEMPLATES[0].build(); let r = await advance({ definition: d, state: { ...initialState(), nodeId: 'dial' }, effects: effects(), nowMs: 0 });
    r = await advance({ definition: d, state: r.state, input: { type: 'call_answered' }, effects: effects(), nowMs: 0 });
    r = await advance({ definition: d, state: r.state, input: { type: 'call_ended', result: 'dropped' }, effects: effects(), nowMs: 0 });
    assert.equal(r.status, 'completed'); assert.equal(r.state.outcome, 'dropped');
  });
  test('ignores an input that does not match what the run is waiting for', async () => {
    const d = retryFlow(); let r = await advance({ definition: d, state: initialState(), effects: effects(), nowMs: 0 });
    const again = await advance({ definition: d, state: r.state, input: { type: 'dtmf', digits: '1' }, effects: effects(), nowMs: 0 });
    assert.equal(again.ignored, true); assert.equal(again.status, 'calling');
  });
});

describe('simulator', () => {
  test('plays the order confirmation workflow end to end on a virtual clock', async () => {
    const d = WORKFLOW_TEMPLATES[0].build();
    const run = await simulate({ definition: d, scenario: { values: { 'order.status': 'PENDING' }, calls: [{ result: 'answered', keys: ['1'] }] } });
    assert.equal(run.ok, true); assert.equal(run.outcome, 'confirmed');
    assert.equal(Math.round(run.durationMs / 60_000), 60);
    const heard = run.transcript.filter((t) => t.kind === 'hear').map((t) => t.text);
    assert.ok(heard[0].includes('আপনার দোকান')); assert.ok(heard.some((t) => t.includes('নিশ্চিত করা হয়েছে')));
    assert.ok(run.transcript.some((t) => t.kind === 'press' && t.text.includes('presses 1')));
  });
  test('takes the skip path when the condition is not met', async () => {
    const run = await simulate({ definition: WORKFLOW_TEMPLATES[0].build(), scenario: { values: { 'order.status': 'CONFIRMED' } } });
    assert.equal(run.outcome, 'not_needed'); assert.equal(run.callsPlaced, 0);
  });
  test('follows retries through no-answer results and reports each attempt', async () => {
    const run = await simulate({ definition: WORKFLOW_TEMPLATES[0].build(), scenario: { values: { 'order.status': 'PENDING' }, calls: [{ result: 'no_answer' }] } });
    assert.equal(run.outcome, 'unreached'); assert.equal(run.callsPlaced, 3);
    assert.ok(run.transcript.some((t) => t.kind === 'wait'));
  });
  test('the path explorer reports a broken workflow instead of passing it', async () => {
    const d = def([trig, N('dial', 'place_call'), N('p', 'voice_prompt', { text: '{business_name}' }), N('h', 'end_call', { goodbye: '' }), N('u', 'update_order', { action: 'start_confirmation' }), N('e', 'end', { outcome: 'ok' })],
      [E('start', 'next', 'dial'), E('dial', 'answered', 'p'), E('p', 'next', 'h'), E('h', 'next', 'u'), E('u', 'done', 'e')]);
    d.settings.maxSteps = 5; const x = await explore({ definition: d });
    assert.ok(x.failureCount > 0); assert.equal(x.failures[0].error, 'step_limit');
  });
  test('explores condition branches both ways and bounds the number of paths', async () => {
    const d = def([trig, N('c1', 'condition', { rule: { field: 'order.total', op: 'gt', value: 1 } }), N('c2', 'condition', { rule: { field: 'order.total', op: 'gt', value: 2 } }), N('a', 'end', { outcome: 'a' }), N('b', 'end', { outcome: 'b' }), N('c', 'end', { outcome: 'c' })],
      [E('start', 'next', 'c1'), E('c1', 'true', 'a'), E('c1', 'false', 'c2'), E('c2', 'true', 'b'), E('c2', 'false', 'c')]);
    const x = await explore({ definition: d }); assert.equal(x.paths, 3); assert.deepEqual(Object.keys(x.outcomes).sort(), ['a', 'b', 'c']);
    const capped = await explore({ definition: WORKFLOW_TEMPLATES[0].build(), maxPaths: 10 }); assert.equal(capped.truncated, true); assert.equal(capped.paths, 10);
  });
});
