import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { INBOUND_EVENTS, OUTBOUND_EVENTS, OUTBOUND_SAMPLES, TEST_EVENT_TYPE, SIGNATURE_SPEC, API_KEY_SCOPES } from '../../packages/contracts/src/index.mjs';
import { validate } from '../../packages/validation/src/index.mjs';
import { dataSchemaFor, envelopeSchema } from '../../apps/api/src/common/event-schemas.mjs';

const fixture = JSON.parse(fs.readFileSync('tests/fixtures/events/order.created.v1.json', 'utf8'));

test('the example event of the plan (section 11.4) satisfies the envelope and the order schema', () => {
  const envelope = validate(envelopeSchema, fixture);
  assert.ok(envelope.ok, JSON.stringify(envelope.errors));
  const data = validate(dataSchemaFor(fixture.event_type), envelope.value.data);
  assert.ok(data.ok, JSON.stringify(data.errors));
});

test('every standard event field of the plan is part of the contract', () => {
  const required = Object.keys(envelopeSchema.shape);
  for (const field of ['event_id', 'event_type', 'occurred_at', 'schema_version', 'correlation_id', 'external_entity_id', 'data']) assert.ok(required.includes(field), field);
  // received_at and business_id are assigned by the platform, never accepted from the sender.
  assert.ok(!required.includes('business_id') && !required.includes('received_at'));
});

test('the order schema is strict, so fields the call does not need are refused', () => {
  const bad = structuredClone(fixture);
  bad.data.customer.address = 'House 4, Road 2';
  const r = validate(dataSchemaFor('order.created'), bad.data);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.path === 'customer.address'));
});

test('every inbound event type from the plan use cases has a schema, and order types are strict', () => {
  for (const type of ['order.created', 'payment.due', 'payment.received', 'shipment.out_for_delivery', 'order.delivered', 'appointment.upcoming', 'booking.created', 'service.completed', 'checkout.abandoned', 'callback.requested']) assert.ok(INBOUND_EVENTS[type], type);
  assert.equal(validate(dataSchemaFor('order.processing'), { order_id: 'A1', surprise: 1 }).ok, false);
  assert.equal(validate(dataSchemaFor('payment.due'), { anything: 'goes', nested: { ok: true } }).ok, true);
});

test('every outbound event of the plan (section 11.2) exists and has a sample for the test sender', () => {
  const plan = ['call.scheduled', 'call.started', 'call.completed', 'call.failed', 'order.confirmed', 'order.cancellation_requested', 'agent.requested', 'callback.scheduled', 'workflow.completed'];
  assert.deepEqual(Object.keys(OUTBOUND_EVENTS), plan);
  for (const type of [TEST_EVENT_TYPE, ...plan]) assert.ok(OUTBOUND_SAMPLES[type], type);
  assert.match(OUTBOUND_SAMPLES['order.cancellation_requested'].note, /not cancelled/);
  assert.ok('provider_outcome' in OUTBOUND_SAMPLES['call.completed'] && 'customer_response' in OUTBOUND_SAMPLES['call.completed'], 'provider outcome and customer intent are separate fields');
});

test('the signature specification matches what the code sends', () => {
  assert.equal(SIGNATURE_SPEC.header, 'x-vap-signature');
  assert.equal(SIGNATURE_SPEC.algorithm, 'HMAC-SHA256');
  assert.equal(SIGNATURE_SPEC.toleranceSeconds, 300);
  assert.deepEqual(Object.keys(API_KEY_SCOPES).sort(), ['events:write', 'health:read', 'orders:read', 'orders:write']);
});
