import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  CONNECTOR_PROFILES, REQUIRED_TARGETS, TRANSFORMS, dryRun, getPath, isValidSourcePath, isValidTargetPath, mapRequest, parsePath, renderTemplate, ruleMatches, selectRule, setPath,
  validateInboundRules, validateOutboundRules, verifyRequest, placeholdersOf, externalEventId, hasErrors,
} from '../../packages/connector-kit/src/index.mjs';

const EVENT_TYPES = ['order.created', 'order.updated', 'order.processing', 'order.cancelled', 'order.cancellation_requested', 'shipment.shipped', 'shipment.out_for_delivery', 'order.delivered', 'payment.due', 'payment.received', 'callback.requested'];
const OUT_TYPES = ['order.confirmed', 'order.cancellation_requested', 'call.completed', 'call.failed', 'agent.requested'];

test('paths read nested values and lists, refuse prototype keys, and only write plain object paths', () => {
  const body = { a: { b: [{ c: 1 }, { c: 2 }] }, list: ['x', 'y'], 'x-y': 1 };
  assert.equal(getPath(body, 'a.b[1].c'), 2);
  assert.deepEqual(getPath(body, 'a.b[*].c'), [1, 2]);
  assert.equal(getPath(body, 'list[0]'), 'x'); assert.equal(getPath(body, 'a.zzz.c'), undefined); assert.equal(getPath(body, 'x-y'), 1);
  for (const bad of ['__proto__.x', 'a.constructor', 'prototype', '', 'a..b', 'a.b[', '1a', 'a b']) assert.equal(parsePath(bad), null, bad);
  assert.equal(getPath({}, 'constructor'), undefined, 'inherited properties are not read');
  assert.equal(getPath(JSON.parse('{"__proto__": {"x": 1}}'), '__proto__.x'), undefined);
  const target = {};
  assert.equal(setPath(target, 'customer.name', 'A'), true); assert.deepEqual(target, { customer: { name: 'A' } });
  assert.equal(setPath(target, 'a.b.c.d.e', 1), false, 'deeper than four'); assert.equal(setPath(target, 'items[0]', 1), false, 'no indexes in a target');
  assert.equal(setPath(target, '__proto__.polluted', 1), false); assert.equal({}.polluted, undefined);
  assert.ok(isValidSourcePath('a.b[0].c') && !isValidSourcePath('a..b')); assert.ok(isValidTargetPath('customer.phone') && !isValidTargetPath('a[0]'));
});

test('transforms convert what other systems send and refuse what they cannot convert', () => {
  assert.equal(TRANSFORMS.number('1,200.50'), 1200.5); assert.equal(TRANSFORMS.number('BDT 1200'), 1200); assert.equal(TRANSFORMS.number('abc'), undefined);
  assert.equal(TRANSFORMS.number('\u09E7\u09E8\u09E6\u09E6'), 1200, 'Bangla digits'); assert.equal(TRANSFORMS.integer('3.9'), 3); assert.equal(TRANSFORMS.string(12), '12'); assert.equal(TRANSFORMS.string({}), undefined);
  assert.equal(TRANSFORMS.boolean('yes'), true); assert.equal(TRANSFORMS.boolean('0'), false); assert.equal(TRANSFORMS.boolean('maybe'), undefined);
  assert.equal(TRANSFORMS.datetime('2026-12-15T10:00:00'), '2026-12-15T10:00:00Z', 'no zone means UTC');
  assert.equal(TRANSFORMS.datetime('2026-12-15T16:00:00+06:00'), '2026-12-15T10:00:00Z'); assert.equal(TRANSFORMS.datetime(1765792800), '2025-12-15T10:00:00Z'); assert.equal(TRANSFORMS.datetime(1765792800000), '2025-12-15T10:00:00Z');
  assert.equal(TRANSFORMS.datetime('2026-12-15'), '2026-12-15T00:00:00Z'); assert.equal(TRANSFORMS.datetime('not a date'), undefined);
  assert.equal(TRANSFORMS.minor_to_major(12050), 120.5); assert.equal(TRANSFORMS.major_to_minor('120.5'), 12050); assert.equal(TRANSFORMS.digits('+880 1711-000001'), '+8801711000001');
});

test('a rule builds event data from joins, fallbacks, fixed values, header values, translated values and lists', () => {
  const rule = { id: 'r', event: 'order.created', fields: [
    { to: 'order_id', from: 'id', transform: 'string', required: true },
    { to: 'customer.name', join: ['first', 'last'] }, { to: 'customer.phone', coalesce: ['phone', 'alt.phone'] }, { to: 'customer.language', value: 'bn' },
    { to: 'status', from: 'state', map: { values: { paid: 'PROCESSING' }, default: 'PENDING' } }, { to: 'topic', header: 'X-Topic' },
    { to: 'note', from: 'missing', default: 'none' },
    { to: 'items', each: 'lines', required: true, fields: [{ to: 'name', from: 'title', required: true }, { to: 'quantity', from: 'qty', transform: 'integer' }] },
  ] };
  const r = mapRequest(rule, { body: { id: 7, first: 'Rahim', last: 'Uddin', alt: { phone: '017' }, state: 'refunded', lines: [{ title: 'A', qty: '2' }, { title: 'B', qty: 1 }] }, headers: { 'X-TOPIC': 'order.created' } });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.data, { order_id: '7', customer: { name: 'Rahim Uddin', phone: '017', language: 'bn' }, status: 'PENDING', topic: 'order.created', note: 'none', items: [{ name: 'A', quantity: 2 }, { name: 'B', quantity: 1 }] });
  const bad = mapRequest(rule, { body: { first: 'A', lines: [{ qty: 1 }] }, headers: {} });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.map((e) => e.path).sort(), ['items[0].name', 'order_id']);
  assert.equal(mapRequest({ id: 'x', event: 'e', fields: [{ to: 'v', from: 'v', map: { values: { a: 'b' } } }] }, { body: { v: 'zzz' }, headers: {} }).data.v, undefined, 'an unmapped value without a default is dropped');
  assert.equal(mapRequest({ id: 'x', event: 'e', fields: [{ to: 'v', from: 'v', map: { values: { a: 'b' }, passThrough: true } }] }, { body: { v: 'zzz' }, headers: {} }).data.v, 'zzz');
});

test('conditions choose the first rule that holds; a rule without a condition holds for everything', () => {
  const rules = [
    { id: 'a', when: { source: 'header', key: 'x-topic', equals: 'one' } }, { id: 'b', when: { source: 'body', key: 'event.type', in: ['two', 'three'] } },
    { id: 'c', when: { source: 'body', key: 'tag', contains: 'vip' } }, { id: 'd', when: { source: 'body', key: 'flag', exists: true } }, { id: 'e' },
  ];
  const pick = (body, headers = {}) => selectRule(rules, { body, headers })?.id;
  assert.equal(pick({}, { 'X-Topic': 'one' }), 'a'); assert.equal(pick({ event: { type: 'three' } }), 'b'); assert.equal(pick({ tag: 'is-vip-customer' }), 'c');
  assert.equal(pick({ flag: 0 }), 'd', 'a value of zero is present'); assert.equal(pick({ flag: '' }), 'e', 'an empty value is not present'); assert.equal(pick({}), 'e');
  assert.equal(selectRule(rules.slice(0, 4), { body: {}, headers: {} }), null);
  assert.equal(ruleMatches(undefined, { body: {}, headers: {} }), true); assert.equal(ruleMatches({ source: 'body', key: 'a', equals: 1 }, { body: { a: '1' }, headers: {} }), true, 'compared as text');
});

test('the delivery id comes from a header or a body field and is never an object', () => {
  const rule = { eventId: { source: 'header', key: 'X-Delivery' } };
  assert.equal(externalEventId(rule, { body: {}, headers: { 'x-delivery': 'd1' } }), 'd1');
  assert.equal(externalEventId({ eventId: { source: 'body', key: 'meta.id' } }, { body: { meta: { id: 5 } }, headers: {} }), '5');
  assert.equal(externalEventId({ eventId: { source: 'body', key: 'meta' } }, { body: { meta: { id: 5 } }, headers: {} }), null);
  assert.equal(externalEventId({}, { body: {}, headers: {} }), null);
});

test('signatures: hex, base64, prefix, shared header, bearer, rotation, and everything that must fail', () => {
  const secret = 'whsec_current'; const old = 'whsec_old'; const raw = '{"a":1}';
  const h = (s, enc = 'hex') => createHmac('sha256', s).update(raw).digest(enc);
  const check = (extra) => verifyRequest({ scheme: 'hmac_sha256', secrets: [secret], rawBody: raw, headers: {}, ...extra });
  assert.equal(check({ headers: { 'x-signature': h(secret) } }).valid, true);
  assert.equal(check({ headers: { 'x-signature': h(secret).toUpperCase() } }).valid, true, 'hex is case-insensitive');
  assert.equal(check({ encoding: 'base64', header: 'x-sig', headers: { 'x-sig': h(secret, 'base64') } }).valid, true);
  assert.equal(check({ prefix: 'sha256=', headers: { 'x-signature': `sha256=${h(secret)}` } }).valid, true);
  assert.equal(check({ prefix: 'sha256=', headers: { 'x-signature': h(secret) } }).reason, 'bad_signature');
  assert.equal(check({ headers: {} }).reason, 'missing_signature'); assert.equal(check({ headers: { 'x-signature': h('other') } }).reason, 'bad_signature');
  assert.equal(check({ headers: { 'x-signature': h(secret) }, rawBody: '{"a":2}' }).valid, false, 'a changed body fails');
  assert.equal(check({ secrets: [secret, old], headers: { 'x-signature': h(old) } }).valid, true, 'rotation');
  assert.equal(check({ secrets: [], headers: { 'x-signature': h(secret) } }).reason, 'no_secret');
  assert.equal(verifyRequest({ scheme: 'shared_header', secrets: [secret], header: 'x-token', headers: { 'x-token': secret }, rawBody: '' }).valid, true);
  assert.equal(verifyRequest({ scheme: 'shared_header', secrets: [secret], header: 'x-token', headers: { 'x-token': `${secret}x` }, rawBody: '' }).valid, false);
  assert.equal(verifyRequest({ scheme: 'bearer', secrets: [secret], headers: { authorization: `Bearer ${secret}` }, rawBody: '' }).valid, true);
  assert.equal(verifyRequest({ scheme: 'bearer', secrets: [secret], headers: { authorization: secret }, rawBody: '' }).valid, false);
  assert.equal(verifyRequest({ scheme: 'platform_signature', secrets: [secret], headers: { 'x-vap-signature': 'x' }, rawBody: '' }).reason, 'unsupported_scheme', 'needs the platform verifier');
  assert.equal(verifyRequest({ scheme: 'platform_signature', secrets: [secret], headers: { 'x-vap-signature': 'x' }, rawBody: '', platformVerify: () => ({ valid: true }) }).valid, true);
  assert.equal(verifyRequest({ scheme: 'nonsense', secrets: [secret], headers: {}, rawBody: '' }).reason, 'unsupported_scheme');
});

test('templates keep the type of a lone placeholder, fill text, report what was missing and refuse a body that is too large', () => {
  const ctx = { event: { id: 'e1', type: 'order.confirmed' }, data: { order_id: 'O-1', total: 120, tags: ['a'], nested: { x: 1 } } };
  const r = renderTemplate({ id: '{{data.order_id}}', total: '{{ data.total }}', label: 'Order {{data.order_id}} ({{event.type}})', none: '{{data.gone}}', text: 'x{{data.gone}}y', list: ['{{data.tags}}'], keep: 5, nested: '{{data.nested}} and {{data.tags}}' }, ctx);
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, { id: 'O-1', total: 120, label: 'Order O-1 (order.confirmed)', none: null, text: 'xy', list: [['a']], keep: 5, nested: '{"x":1} and ["a"]' });
  assert.deepEqual(r.missing, ['data.gone']);
  assert.deepEqual(placeholdersOf({ a: '{{event.id}}', b: ['{{data.x}} {{data.y}}'] }).sort(), ['data.x', 'data.y', 'event.id']);
  assert.equal(renderTemplate({ a: '{{__proto__.x}}' }, ctx).missing.length, 1, 'a prototype path finds nothing');
  const huge = renderTemplate({ big: Array.from({ length: 2000 }, () => '{{data.order_id}}-padding-padding') }, ctx);
  assert.equal(huge.ok, false); assert.match(huge.error, /limit/);
});

test('validation lists every problem with a path and keeps warnings apart from errors', () => {
  const rules = [
    { id: 'Bad Id', event: 'nope', fields: [] }, { id: 'a', event: 'order.created', when: { source: 'body', key: 'x' }, fields: [{ to: 'order_id', from: 'id' }, { to: 'order_id', from: 'x' }, { to: 'items', each: 'l', fields: [{ to: 'n', each: 'm', fields: [{ to: 'q', from: 'q' }] }] }, { to: 'z', from: 'a..b' }, { to: 'y', from: 'a', value: 1 }, { to: 'w', from: 'a', transform: 'rot13' }] },
    { id: 'catch', event: 'callback.requested', fields: [{ to: 'v', value: 'x' }] }, { id: 'after', event: 'callback.requested', fields: [{ to: 'v', value: 'x' }] },
  ];
  const issues = validateInboundRules(rules, { eventTypes: EVENT_TYPES });
  const text = issues.map((i) => `${i.severity}:${i.path}:${i.message}`).join('\n');
  for (const needle of ['must be lowercase', 'must be a platform event type', 'add at least one field', 'use exactly one of', 'is filled twice', 'cannot hold another list', 'is not a valid path', 'choose one source', 'must be one of', 'order.created needs customer.phone']) assert.ok(text.includes(needle), needle);
  assert.ok(issues.some((i) => i.severity === 'warning' && /never used/.test(i.message)), 'a catch-all before other rules warns');
  assert.equal(hasErrors(issues), true);
  assert.equal(validateInboundRules('nope', {})[0].message, 'must be a list');
  assert.equal(validateInboundRules(Array.from({ length: 21 }, (_, i) => ({ id: `r${i}`, event: 'callback.requested', when: { source: 'body', key: 'a', equals: 1 }, fields: [{ to: 'v', value: 'x' }] })), { eventTypes: EVENT_TYPES }).some((i) => /at most 20/.test(i.message)), true);
  const out = validateOutboundRules([{ id: 'x', events: ['nope'], body: { a: '{{secret.x}}', b: '{{data.a..b}}' } }, { id: 'x', events: [], body: 'text' }], { eventTypes: OUT_TYPES });
  const o = out.map((i) => i.message).join('\n');
  for (const needle of ['list 1 to 12 platform events', 'must start with event. or data.', 'is used twice', 'must be a JSON object or list']) assert.ok(o.includes(needle), needle);
  assert.equal(validateOutboundRules([{ id: 'ok', events: ['*'], when: { key: 'order_id', equals: '1' }, body: { a: '{{data.order_id}}' } }], { eventTypes: OUT_TYPES }).length, 0);
});

test('every starter profile validates, maps its own sample, and is honest about what was not checked', () => {
  assert.equal(CONNECTOR_PROFILES.length, 8);
  for (const p of CONNECTOR_PROFILES) {
    assert.deepEqual(validateInboundRules(p.rules, { eventTypes: EVENT_TYPES }).filter((i) => i.severity === 'error'), [], p.id);
    assert.deepEqual(validateOutboundRules(p.outboundRules, { eventTypes: OUT_TYPES }), [], p.id);
    for (const s of p.samples) { const r = dryRun(p.rules, { body: s.body, headers: s.headers }); assert.equal(r.ok, true, `${p.id}: ${JSON.stringify(r.errors)}`); assert.ok(r.matched, p.id); }
    if (!p.verified) assert.ok(p.notes.some((n) => /Not yet checked against a live account/.test(n)), `${p.id} says it is unverified`);
    for (const rule of p.rules) for (const target of REQUIRED_TARGETS[rule.event] ?? []) assert.ok(rule.fields.some((f) => f.to === target), `${p.id}/${rule.id} fills ${target}`);
  }
  const shopify = CONNECTOR_PROFILES.find((p) => p.id === 'shopify');
  const r = dryRun(shopify.rules, { body: shopify.samples[0].body, headers: shopify.samples[0].headers });
  assert.equal(r.data.order_id, '450789469'); assert.equal(r.data.total_amount, 1200); assert.equal(r.data.items[0].unit_price, 600); assert.equal(r.data.customer.phone, '+8801711000001');
  assert.equal(r.eventId, 'shp-evt-1'); assert.equal(r.occurredAt, '2026-12-15T10:00:00Z');
  const none = dryRun(shopify.rules, { body: {}, headers: { 'x-shopify-topic': 'products/create' } });
  assert.equal(none.matched, null);
});
