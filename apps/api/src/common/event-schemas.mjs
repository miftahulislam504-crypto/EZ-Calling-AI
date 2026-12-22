import { EXTERNAL_ID_PATTERN, IDEMPOTENCY_KEY_PATTERN, INBOUND_EVENTS, LANGUAGE_CODES, SCHEMA_VERSIONS, v } from './platform.mjs';

// Event envelope and per-type payload validation (plan section 4.3). Objects are strict: fields the platform does not need are refused,
// which keeps personal data to what a call requires (plan section 11.4).

const externalId = v.string({ min: 1, max: 100, pattern: EXTERNAL_ID_PATTERN, patternMessage: 'may contain letters, digits and . _ : / # -' });
const currency = v.string({ min: 3, max: 3, pattern: /^[A-Za-z]{3}$/, patternMessage: 'must be a three-letter currency code such as BDT' });
const amount = v.number({ min: 0, max: 1_000_000_000 });
const itemSchema = v.object({ name: v.string({ min: 1, max: 200 }), quantity: v.integer({ min: 1, max: 10_000 }), sku: v.optional(v.string({ max: 64 })), unit_price: v.optional(amount) });
// Phase 8 part 4: any language of the catalog (Bangla, English and the regional varieties); a code the workspace has not enabled falls back when a call is made.
const language = v.oneOf(LANGUAGE_CODES);

// Optional consent the customer gave at checkout (plan section 4.4). Absent means: the order itself is the basis for the confirmation call.
const consent = v.object({ transactional: v.optional(v.boolean()), promotional: v.optional(v.boolean()), source: v.optional(v.string({ min: 1, max: 64 })), text_version: v.optional(v.string({ min: 1, max: 32 })), recorded_at: v.optional(v.datetime()) });
const customerFull = v.object({ name: v.string({ min: 1, max: 120 }), phone: v.string({ min: 3, max: 32 }), language: v.optional(language), consent: v.optional(consent) });
const customerPartial = v.object({ name: v.optional(v.string({ min: 1, max: 120 })), phone: v.optional(v.string({ min: 3, max: 32 })), language: v.optional(language), consent: v.optional(consent) });
const shared = { currency: v.optional(currency), status: v.optional(v.string({ min: 1, max: 32 })), placed_at: v.optional(v.datetime()) };

export const orderFullSchema = v.object({ order_id: externalId, customer: customerFull, items: v.array(itemSchema, { min: 1, max: 100 }), total_amount: amount, ...shared });
export const orderPartialSchema = v.object({ order_id: externalId, customer: v.optional(customerPartial), items: v.optional(v.array(itemSchema, { min: 1, max: 100 })), total_amount: v.optional(amount), ...shared });
const transitionSchema = v.object({ order_id: externalId, reason: v.optional(v.string({ max: 200 })), tracking_id: v.optional(v.string({ max: 64 })), carrier: v.optional(v.string({ max: 64 })) });
export const cancelRequestSchema = v.object({ mode: v.optional(v.oneOf(['cancelled', 'requested'])), reason: v.optional(v.string({ max: 200 })) });
const generic = v.jsonObject({ maxBytes: 16_384 });

export const ORDER_EVENT_TYPES = Object.freeze(['order.created', 'order.updated', 'order.processing', 'order.cancelled', 'order.cancellation_requested', 'shipment.shipped', 'shipment.out_for_delivery', 'order.delivered']);

/** Payload schema for an inbound event type. Order and shipment events are strict; other types are accepted as bounded JSON for later workflows. */
export const dataSchemaFor = (type) => {
  if (type === 'order.created') return orderFullSchema;
  if (type === 'order.updated') return orderPartialSchema;
  return ORDER_EVENT_TYPES.includes(type) ? transitionSchema : generic;
};

export const envelopeSchema = v.object({
  event_id: v.string({ min: 1, max: 128, pattern: IDEMPOTENCY_KEY_PATTERN, patternMessage: 'may contain letters, digits and . _ : -' }),
  event_type: v.oneOf(Object.keys(INBOUND_EVENTS)),
  schema_version: v.oneOf(SCHEMA_VERSIONS),
  occurred_at: v.datetime(),
  correlation_id: v.optional(v.string({ min: 8, max: 100, pattern: /^[A-Za-z0-9._:-]+$/, patternMessage: 'may contain letters, digits and . _ : -' })),
  external_entity_id: v.optional(externalId),
  data: v.jsonObject({ maxBytes: 65_536 }),
});

/** The business record an event is about, used as external_entity_id. */
export function entityIdFor(data, declared) {
  const candidate = data.order_id ?? declared ?? data.entity_id ?? data.id ?? null;
  return candidate === null ? null : String(candidate).slice(0, 100);
}

/** Replace phone numbers with a masked form for display. Names stay visible; nothing else is altered. */
export function maskPayload(value, mask) {
  if (Array.isArray(value)) return value.map((item) => maskPayload(item, mask));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, /phone/i.test(k) && typeof x === 'string' ? mask(x) : maskPayload(x, mask)]));
  return value;
}
