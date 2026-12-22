import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKET_LIMITS } from '../../packages/contracts/src/index.mjs';
import { WORKFLOW_TEMPLATES, templateByKey, validateDefinition } from '../../packages/workflow-engine/src/index.mjs';
import { applyParameters, checkListingMeta, checkParameters, diffDefinitions, makePortable, normalizeTags, openRequirements, parameterDefaults, ratingSummary, scanDefinition, scanListingText, scanText, slugify } from '../../packages/marketplace-kit/src/index.mjs';

test('the scan finds the private things people leave in wording', () => {
  const kinds = (t) => scanText(t).map((f) => f.kind).sort();
  assert.deepEqual(kinds('Call 01712345678 now'), ['phone']); assert.deepEqual(kinds('Call +880 1712 345678'), ['phone']); assert.deepEqual(kinds('ring ০১৭১২৩৪৫৬৭৮'), ['phone']);
  assert.deepEqual(kinds('mail me at someone@example.com'), ['email']); assert.deepEqual(kinds('see https://shop.example/x'), ['url']); assert.deepEqual(kinds('visit www.shop.example'), ['url']);
  assert.ok(kinds('card 4111 1111 1111 1111').includes('card')); assert.ok(!kinds('Call +880 1712 345678').includes('card'), 'a long phone number is not a card'); assert.deepEqual(kinds('Please tell us your OTP'), ['secret_request']); assert.deepEqual(kinds('আপনার পাসওয়ার্ড বলুন'), ['secret_request']);
  assert.deepEqual(kinds('Press 1 to confirm order 77. Total 1200 taka'), [], 'ordinary numbers are fine'); assert.deepEqual(kinds(''), []); assert.deepEqual(kinds(null), []);
});

test('no official template carries private data, and every text field of a definition is read', () => {
  for (const t of WORKFLOW_TEMPLATES) assert.deepEqual(scanDefinition(t.build()).findings, [], t.key);
  const d = templateByKey('order_confirmation').build();
  d.nodes.find((n) => n.id === 'intro').config.text += ' Call 01712345678';
  d.nodes.find((n) => n.id === 'menu').config.translations = { en: 'Mail a@b.co' };
  d.nodes.find((n) => n.id === 'alert').config.body = 'See https://x.example';
  const found = scanDefinition(d); assert.equal(found.clean, false);
  assert.deepEqual(found.findings.map((f) => `${f.nodeId}:${f.field}:${f.kind}`).sort(), ['alert:body:url', 'intro:text:phone', 'menu:translations.en:email']);
});

test('making a workflow portable removes the settings of one workspace and lists them', () => {
  const d = templateByKey('abandoned_checkout').build();
  d.nodes.find((n) => n.type === 'place_call').config.callerId = '+8809600000000'; d.nodes.find((n) => n.type === 'place_call').config.spokenName = 'এসিএমই';
  d.nodes.push({ id: 'sms', type: 'send_message', label: 'Text', config: { channel: 'sms', templateId: 'tmpl-123' }, position: { x: 0, y: 0 } });
  d.nodes.push({ id: 'cond', type: 'condition', label: 'Segment', config: { rule: { all: [{ field: 'customer.segment', op: 'eq', value: 'seg-1' }] } }, position: { x: 0, y: 0 } });
  const before = JSON.stringify(d); const p = makePortable(d);
  assert.equal(JSON.stringify(d), before, 'the original is not changed');
  assert.equal(p.definition.nodes.find((n) => n.id === 'sms').config.templateId, ''); assert.equal(p.definition.nodes.find((n) => n.type === 'place_call').config.callerId, ''); assert.equal(p.definition.nodes.find((n) => n.id === 'cond').config.rule.all[0].value, '');
  const kinds = p.requirements.map((r) => `${r.nodeId}:${r.kind}:${r.optional}`);
  assert.ok(kinds.includes('sms:message_template:false')); assert.ok(kinds.some((k) => k.endsWith(':caller_id:true'))); assert.ok(kinds.includes('cond:segment:false')); assert.ok(kinds.some((k) => k.endsWith(':brand:true')));
  assert.equal(JSON.stringify(p.definition).includes('tmpl-123') || JSON.stringify(p.definition).includes('+8809600000000') || JSON.stringify(p.definition).includes('seg-1'), false, 'nothing of the workspace is left');
  assert.deepEqual(makePortable(p.definition).requirements, [], 'a portable definition has nothing more to remove');
  assert.deepEqual(openRequirements(p.definition).map((r) => r.nodeId), ['sms']);
});

test('parameters: declared against real fields, applied inside their range, and the box title follows', () => {
  const d = templateByKey('order_confirmation').build();
  const params = [{ id: 'wait_minutes', label: 'Minutes to wait', type: 'integer', nodeId: 'hold', path: 'minutes', min: 5, max: 1440, nodeLabel: 'Wait {value} minutes' }, { id: 'gap', label: 'Gap', type: 'integer', nodeId: 'retry', path: 'gapMinutes', min: 5, max: 720 }];
  assert.deepEqual(checkParameters(d, params), []); assert.deepEqual(parameterDefaults(d, params).map((p) => p.default), [60, 30]);
  const ok = applyParameters(d, params, { wait_minutes: 20 }); assert.deepEqual(ok.problems, []); assert.equal(ok.definition.nodes.find((n) => n.id === 'hold').config.minutes, 20); assert.equal(ok.definition.nodes.find((n) => n.id === 'hold').label, 'Wait 20 minutes'); assert.equal(d.nodes.find((n) => n.id === 'hold').config.minutes, 60, 'the source is untouched');
  assert.ok(validateDefinition(ok.definition).ok);
  assert.equal(applyParameters(d, params, { wait_minutes: 2 }).problems.length, 1); assert.equal(applyParameters(d, params, { wait_minutes: 'x' }).problems.length, 1); assert.equal(applyParameters(d, params, { nothing: 1 }).problems.length, 1);
  assert.ok(checkParameters(d, [{ id: 'xx', label: 'X', type: 'integer', nodeId: 'nope', path: 'minutes', min: 1, max: 2 }])[0].includes('does not exist'));
  assert.ok(checkParameters(d, [{ id: 'xx', label: 'X', type: 'integer', nodeId: 'hold', path: 'nofield', min: 1, max: 2 }])[0].includes('whole number'));
  assert.ok(checkParameters(d, [{ id: 'xx', label: 'X', type: 'integer', nodeId: 'hold', path: 'minutes', min: 1, max: 5 }]).some((p) => p.includes('outside the allowed range')));
  assert.equal(checkParameters(d, [params[0], params[0]]).length, 1, 'ids are unique'); assert.equal(checkParameters(d, Array.from({ length: 9 }, (_, i) => ({ ...params[0], id: `p${i}x` })), { max: 8 })[0], 'Offer at most 8 settings');
  assert.equal(checkParameters(d, [{ ...params[0], id: 'Bad Id' }]).length, 1);
});

test('differences between two versions are described in plain terms', () => {
  const a = templateByKey('order_confirmation').build(); const b = structuredClone(a);
  assert.equal(diffDefinitions(a, b).identical, true);
  b.nodes.find((n) => n.id === 'intro').config.text += ' Extra.'; b.nodes.find((n) => n.id === 'hold').config.minutes = 10; b.nodes = b.nodes.filter((n) => n.id !== 'done_cb'); b.nodes.push({ id: 'new', type: 'end', label: 'New', config: {}, position: { x: 0, y: 0 } });
  b.edges = b.edges.filter((e) => e.to !== 'done_cb');
  const d = diffDefinitions(a, b);
  assert.deepEqual(d.added.map((n) => n.id), ['new']); assert.deepEqual(d.removed.map((n) => n.id), ['done_cb']);
  assert.deepEqual(d.changed.map((c) => `${c.id}:${c.wording}`).sort(), ['hold:false', 'intro:true']); assert.ok(d.connections.removed >= 1); assert.equal(d.identical, false);
});

test('ratings: the average and a score that does not reward one lucky review', () => {
  assert.deepEqual(ratingSummary(0, 0), { count: 0, average: null, score: 3.5 }); assert.equal(ratingSummary(5, 1).average, 5);
  assert.ok(ratingSummary(5, 1).score < ratingSummary(900, 200).score, 'one five-star review ranks below two hundred reviews of 4.5'); assert.equal(ratingSummary(-3, -2).count, 0);
});

test('listing words: slugs, tags and the checks', () => {
  assert.equal(slugify('Order confirmation, short!'), 'order-confirmation-short'); assert.equal(slugify('  '), ''); assert.equal(slugify('বাংলা'), ''); assert.ok(slugify('x'.repeat(100)).length <= 48);
  assert.deepEqual(normalizeTags(['Shipping', ' shipping ', 'Order Status', 'x', '!!', 'a'.repeat(30)]), ['shipping', 'order-status']); assert.equal(normalizeTags(Array.from({ length: 20 }, (_, i) => `tag${i}`)).length, 6);
  const ok = { title: 'A good title', summary: 'A summary that is long enough', description: 'Some text', tags: ['one', 'two'] };
  assert.deepEqual(checkListingMeta(ok, MARKET_LIMITS), []);
  assert.equal(checkListingMeta({ ...ok, title: 'ab' }, MARKET_LIMITS).length, 1); assert.equal(checkListingMeta({ ...ok, summary: 'short' }, MARKET_LIMITS).length, 1);
  assert.ok(checkListingMeta({ ...ok, description: 'write to a@b.co' }, MARKET_LIMITS)[0].includes('email')); assert.equal(scanListingText({ tags: ['ok', 'call 01712345678'] }).clean, false);
  assert.equal(checkListingMeta({ ...ok, tags: Array.from({ length: 7 }, (_, i) => `t${i}x`) }, MARKET_LIMITS).length, 1);
});
