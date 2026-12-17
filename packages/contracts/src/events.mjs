// Integration contract shared by the API, the dashboard and the documentation (plan sections 4.2, 4.3, 11).
// Only names, catalogs and constants live here. Payload validation is implemented in the API (modules/events).

export const ENVIRONMENTS = Object.freeze(['test', 'live']);
export const SCHEMA_VERSIONS = Object.freeze(['1.0']);
export const CURRENT_SCHEMA_VERSION = '1.0';

/** Events a website or other business system sends to the platform. */
export const INBOUND_EVENTS = Object.freeze({
  'order.created': 'A customer placed a new order.',
  'order.updated': 'Order details changed (items, total or customer details).',
  'order.processing': 'The business started preparing the order.',
  'order.cancelled': 'The business or customer cancelled the order. This is a completed cancellation.',
  'order.cancellation_requested': 'The customer asked to cancel; the business has not decided yet.',
  'shipment.shipped': 'The order left the warehouse.',
  'shipment.out_for_delivery': 'The courier is delivering the order today.',
  'order.delivered': 'The order reached the customer.',
  'payment.due': 'A payment is due.',
  'payment.received': 'A payment was received.',
  'appointment.upcoming': 'An appointment is coming up.',
  'booking.created': 'A booking was created.',
  'service.completed': 'A service was completed.',
  'checkout.abandoned': 'A checkout was abandoned by a customer who agreed to be contacted.',
  'callback.requested': 'A customer asked to be called back.',
});

/** Events the platform sends to the business through signed webhooks (plan section 11.2). */
export const OUTBOUND_EVENTS = Object.freeze({
  'call.scheduled': 'A call was scheduled for an order or other record.',
  'call.started': 'A call was placed and is in progress.',
  'call.completed': 'A call ended. Includes the provider outcome and the customer response, kept separate.',
  'call.failed': 'A call could not be completed.',
  'order.confirmed': 'The customer confirmed the order by keypad or through an agent.',
  'order.cancellation_requested': 'The customer asked to cancel. The order is not cancelled until the business decides.',
  'agent.requested': 'The customer asked to speak to an agent.',
  'callback.scheduled': 'A callback to the customer was scheduled.',
  'workflow.completed': 'A workflow run finished with its final outcome.',
});

/** Sent only by the test event sender. */
export const TEST_EVENT_TYPE = 'integration.test';

export const API_KEY_SCOPES = Object.freeze({
  'events:write': 'Submit events to POST /api/v1/events.',
  'orders:write': 'Create, update and cancel orders.',
  'orders:read': 'Read orders created through this workspace and environment.',
  'health:read': 'Check the connection with GET /api/v1/integrations/health.',
});
export const DEFAULT_API_KEY_SCOPES = Object.freeze(Object.keys(API_KEY_SCOPES));

export const API_KEY_FORMAT = Object.freeze({ prefix: 'vap', environments: ENVIRONMENTS, publicIdLength: 8 });

export const WEBHOOK_DELIVERY_STATUSES = Object.freeze(['pending', 'sending', 'retrying', 'delivered', 'dead', 'cancelled']);
export const EVENT_STATUSES = Object.freeze(['accepted', 'processed', 'failed', 'rejected']);

/** Signed webhook contract (plan sections 4.2 and 11.3). Receivers verify with the same algorithm. */
export const SIGNATURE_SPEC = Object.freeze({
  header: 'x-vap-signature',
  format: 't=<unix seconds>,v1=<hex hmac>[,v1=<hex hmac>]',
  algorithm: 'HMAC-SHA256',
  signedPayload: '<timestamp> + "." + <raw request body>',
  toleranceSeconds: 300,
  headers: Object.freeze({
    eventId: 'x-vap-event-id', eventType: 'x-vap-event-type', deliveryId: 'x-vap-delivery-id', attempt: 'x-vap-attempt', environment: 'x-vap-environment', timestamp: 'x-vap-timestamp',
  }),
});

/** Events more than this far in the future are refused (clock errors on the sender). */
export const MAX_FUTURE_SKEW_SECONDS = 600;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
export const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9._:/#-]{1,100}$/;

/** Representative payloads for the test event sender and the developer documentation. */
export const OUTBOUND_SAMPLES = Object.freeze({
  'integration.test': { message: 'This is a test event from EZ Calling AI.' },
  'call.scheduled': { order_id: 'ORD-10001', call_id: 'call_sample_1', scheduled_for: '2026-11-22T11:00:00Z', attempt: 1 },
  'call.started': { order_id: 'ORD-10001', call_id: 'call_sample_1', attempt: 1 },
  'call.completed': { order_id: 'ORD-10001', call_id: 'call_sample_1', provider_outcome: 'answered', customer_response: 'confirm', duration_seconds: 38 },
  'call.failed': { order_id: 'ORD-10001', call_id: 'call_sample_1', provider_outcome: 'no_answer', will_retry: true, next_attempt_at: '2026-11-22T12:00:00Z' },
  'order.confirmed': { order_id: 'ORD-10001', confirmed_by: 'customer_keypad', confirmed_at: '2026-11-22T11:01:00Z' },
  'order.cancellation_requested': { order_id: 'ORD-10001', requested_by: 'customer_keypad', requested_at: '2026-11-22T11:01:00Z', note: 'The order is not cancelled until you decide.' },
  'agent.requested': { order_id: 'ORD-10001', call_id: 'call_sample_1', transfer_result: 'transferred' },
  'callback.scheduled': { order_id: 'ORD-10001', callback_at: '2026-11-22T14:00:00Z', reason: 'agent_unavailable' },
  'workflow.completed': { order_id: 'ORD-10001', workflow: 'order_confirmation', outcome: 'confirmed' },
});
