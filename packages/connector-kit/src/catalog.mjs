// Starter profiles. A profile fills in the authentication scheme, the rules and a sample request so a connector starts from something that works,
// not from a blank page. Profiles are starting points: none has been run against a live system in this build, so each says so (`verified: false`)
// and the sample request is the way to check a mapping against what the other system really sends.

const NOTE_UNVERIFIED = 'Field names follow the system\'s public webhook documentation as understood when this was written. Not yet checked against a live account. Send a real test delivery and use "Try a sample" to check every field before going live.';
const BN = { to: 'customer.language', value: 'bn' };
const itemFields = (nameFrom, qtyFrom, priceFrom, skuFrom = 'sku') => ({
  to: 'items', each: undefined, fields: [
    { to: 'name', from: nameFrom, required: true }, { to: 'quantity', from: qtyFrom, transform: 'integer', required: true },
    { to: 'sku', from: skuFrom }, { to: 'unit_price', from: priceFrom, transform: 'number' },
  ],
});
const items = (listPath, nameFrom, qtyFrom, priceFrom) => ({ ...itemFields(nameFrom, qtyFrom, priceFrom), each: listPath, required: true });

const wooOrder = (event, topic) => ({
  id: event.replace('.', '-'), name: event === 'order.created' ? 'Order created' : 'Order updated', event, eventName: `order.${topic}`,
  when: { source: 'header', key: 'x-wc-webhook-topic', equals: `order.${topic}` },
  eventId: { source: 'header', key: 'x-wc-webhook-delivery-id' }, occurredAt: { from: event === 'order.created' ? 'date_created_gmt' : 'date_modified_gmt' },
  fields: [
    { to: 'order_id', from: 'id', transform: 'string', required: true },
    { to: 'customer.name', join: ['billing.first_name', 'billing.last_name'], required: true },
    { to: 'customer.phone', from: 'billing.phone', required: true },
    BN,
    items('line_items', 'name', 'quantity', 'price'),
    { to: 'total_amount', from: 'total', transform: 'number', required: true },
    { to: 'currency', from: 'currency' }, { to: 'status', from: 'status', transform: 'lower' }, { to: 'placed_at', from: 'date_created_gmt', transform: 'datetime' },
  ],
});

const shopifyOrder = (event, topic) => ({
  id: event.replace('.', '-'), name: event === 'order.created' ? 'Order created' : 'Order updated', event, eventName: topic,
  when: { source: 'header', key: 'x-shopify-topic', equals: topic },
  eventId: { source: 'header', key: 'x-shopify-webhook-id' }, occurredAt: { from: event === 'order.created' ? 'created_at' : 'updated_at' },
  fields: [
    { to: 'order_id', from: 'id', transform: 'string', required: true },
    { to: 'customer.name', coalesce: ['shipping_address.name', 'billing_address.name', 'customer.default_address.name'], required: true },
    { to: 'customer.phone', coalesce: ['phone', 'customer.phone', 'shipping_address.phone', 'billing_address.phone'], required: true },
    BN,
    items('line_items', 'title', 'quantity', 'price'),
    { to: 'total_amount', from: 'total_price', transform: 'number', required: true },
    { to: 'currency', from: 'currency' }, { to: 'placed_at', from: 'created_at', transform: 'datetime' },
  ],
});

const confirmBack = [
  { id: 'confirmed', name: 'Order confirmed by the customer', events: ['order.confirmed'], body: { order_id: '{{data.order_id}}', status: 'confirmed', confirmed_by: '{{data.confirmed_by}}', confirmed_at: '{{data.confirmed_at}}', source: 'EZ Calling AI' } },
  { id: 'cancel-request', name: 'Customer asked to cancel', events: ['order.cancellation_requested'], body: { order_id: '{{data.order_id}}', status: 'cancellation_requested', requested_at: '{{data.requested_at}}', source: 'EZ Calling AI' } },
  { id: 'call-result', name: 'Call result', events: ['call.completed', 'call.failed'], body: { order_id: '{{data.order_id}}', event: '{{event.type}}', provider_outcome: '{{data.provider_outcome}}', customer_response: '{{data.customer_response}}' } },
];

/** @type {readonly any[]} */
export const CONNECTOR_PROFILES = Object.freeze([
  {
    id: 'custom_json', label: 'Custom JSON system', category: 'other', direction: 'both', verified: true,
    summary: 'Any system that can send a JSON request. You choose the authentication and the fields.',
    auth: { scheme: 'hmac_sha256', header: 'x-signature', encoding: 'hex', prefix: '' },
    notes: ['Start from one rule and try a sample request. Add rules for more events.'],
    rules: [{ id: 'order-created', name: 'Order created', event: 'order.created', eventName: 'order.created', when: { source: 'body', key: 'type', equals: 'order.created' }, fields: [
      { to: 'order_id', from: 'order.id', transform: 'string', required: true }, { to: 'customer.name', from: 'order.customer_name', required: true }, { to: 'customer.phone', from: 'order.customer_phone', required: true }, BN,
      items('order.items', 'name', 'quantity', 'unit_price'), { to: 'total_amount', from: 'order.total', transform: 'number', required: true }, { to: 'currency', from: 'order.currency' },
    ] }],
    outboundRules: confirmBack,
    samples: [{ label: 'Order created', headers: {}, body: { type: 'order.created', order: { id: 'A-1001', customer_name: 'Rahim Uddin', customer_phone: '01711000001', total: '1,200.00', currency: 'BDT', items: [{ name: 'Product A', quantity: 2, unit_price: '600' }] } } }],
  },
  {
    id: 'woocommerce', label: 'WooCommerce store', category: 'ecommerce', direction: 'both', verified: false,
    summary: 'Order created and order updated webhooks from a WooCommerce store. Signed with a base64 HMAC of the body.',
    auth: { scheme: 'hmac_sha256', header: 'x-wc-webhook-signature', encoding: 'base64', prefix: '' },
    notes: [NOTE_UNVERIFIED, 'In WooCommerce create a webhook with the topic "Order created" and "Order updated", paste the URL and use the secret shown here.'],
    rules: [wooOrder('order.created', 'created'), wooOrder('order.updated', 'updated')],
    outboundRules: confirmBack,
    samples: [{ label: 'Order created', headers: { 'x-wc-webhook-topic': 'order.created', 'x-wc-webhook-delivery-id': 'wc-delivery-1' }, body: { id: 727, status: 'processing', currency: 'BDT', date_created_gmt: '2026-12-15T10:00:00', total: '1200.00', billing: { first_name: 'Rahim', last_name: 'Uddin', phone: '01711000001' }, line_items: [{ name: 'Product A', quantity: 2, sku: 'SKU-A', price: 600 }] } }],
  },
  {
    id: 'shopify', label: 'Shopify store', category: 'ecommerce', direction: 'both', verified: false,
    summary: 'Order created, updated and cancelled webhooks from Shopify. Signed with a base64 HMAC of the body.',
    auth: { scheme: 'hmac_sha256', header: 'x-shopify-hmac-sha256', encoding: 'base64', prefix: '' },
    notes: [NOTE_UNVERIFIED, 'Shopify signs with the app secret. Use the secret shown here as the signing secret of the webhook.'],
    rules: [
      shopifyOrder('order.created', 'orders/create'), shopifyOrder('order.updated', 'orders/updated'),
      { id: 'order-cancelled', name: 'Order cancelled', event: 'order.cancelled', eventName: 'orders/cancelled', when: { source: 'header', key: 'x-shopify-topic', equals: 'orders/cancelled' }, eventId: { source: 'header', key: 'x-shopify-webhook-id' }, occurredAt: { from: 'cancelled_at' }, fields: [{ to: 'order_id', from: 'id', transform: 'string', required: true }, { to: 'reason', from: 'cancel_reason' }] },
    ],
    outboundRules: confirmBack,
    samples: [{ label: 'Order created', headers: { 'x-shopify-topic': 'orders/create', 'x-shopify-webhook-id': 'shp-evt-1' }, body: { id: 450789469, created_at: '2026-12-15T16:00:00+06:00', currency: 'BDT', total_price: '1200.00', phone: '+8801711000001', shipping_address: { name: 'Rahim Uddin' }, line_items: [{ title: 'Product A', quantity: 2, sku: 'SKU-A', price: '600.00' }] } }],
  },
  {
    id: 'crm_generic', label: 'CRM', category: 'crm', direction: 'both', verified: true,
    summary: 'A CRM that sends a callback request or any other contact event as JSON. The generic rule keeps every other event for workflows.',
    auth: { scheme: 'shared_header', header: 'x-webhook-token', encoding: 'hex', prefix: '' },
    notes: ['Shape assumed: {"event":"callback_requested","contact":{"name":"","phone":""},"note":""}. Change the paths to match your CRM.'],
    rules: [
      { id: 'callback', name: 'Callback requested', event: 'callback.requested', eventName: 'callback_requested', when: { source: 'body', key: 'event', equals: 'callback_requested' }, eventId: { source: 'body', key: 'id' }, fields: [
        { to: 'customer.name', from: 'contact.name', required: true }, { to: 'customer.phone', from: 'contact.phone', required: true }, BN, { to: 'note', from: 'note' }] },
      { id: 'other-events', name: 'Any other CRM event', event: 'connector.event', eventName: 'crm.event', eventId: { source: 'body', key: 'id' }, fields: [
        { to: 'kind', from: 'event' }, { to: 'entity_id', from: 'id', transform: 'string' }, { to: 'customer.name', from: 'contact.name' }, { to: 'customer.phone', from: 'contact.phone' }] },
    ],
    outboundRules: confirmBack,
    samples: [{ label: 'Callback requested', headers: {}, body: { id: 'evt-9001', event: 'callback_requested', contact: { name: 'Rahim Uddin', phone: '01711000001' }, note: 'Call after 5 pm' } }],
  },
  {
    id: 'erp_generic', label: 'ERP', category: 'erp', direction: 'both', verified: true,
    summary: 'An ERP that reports order processing, shipment and cancellation. Each report moves the order in EZ Calling AI.',
    auth: { scheme: 'hmac_sha256', header: 'x-signature', encoding: 'hex', prefix: '' },
    notes: ['Shape assumed: {"event":"order_processing","order_no":"...","tracking":{"number":"","carrier":""}}. Change the paths to match your ERP.'],
    rules: [
      { id: 'processing', name: 'Order in processing', event: 'order.processing', eventName: 'order_processing', when: { source: 'body', key: 'event', equals: 'order_processing' }, eventId: { source: 'body', key: 'id' }, fields: [{ to: 'order_id', from: 'order_no', transform: 'string', required: true }] },
      { id: 'shipped', name: 'Shipment created', event: 'shipment.shipped', eventName: 'shipment_created', when: { source: 'body', key: 'event', equals: 'shipment_created' }, eventId: { source: 'body', key: 'id' }, fields: [{ to: 'order_id', from: 'order_no', transform: 'string', required: true }, { to: 'tracking_id', from: 'tracking.number', transform: 'string' }, { to: 'carrier', from: 'tracking.carrier' }] },
      { id: 'cancelled', name: 'Order cancelled', event: 'order.cancelled', eventName: 'order_cancelled', when: { source: 'body', key: 'event', equals: 'order_cancelled' }, eventId: { source: 'body', key: 'id' }, fields: [{ to: 'order_id', from: 'order_no', transform: 'string', required: true }, { to: 'reason', from: 'reason' }] },
    ],
    outboundRules: confirmBack,
    samples: [{ label: 'Shipment created', headers: {}, body: { id: 'erp-55', event: 'shipment_created', order_no: 'ORD-10001', tracking: { number: 'TRK-778', carrier: 'Courier X' } } }],
  },
  {
    id: 'payment_generic', label: 'Payment system', category: 'payment', direction: 'both', verified: true,
    summary: 'A payment gateway or accounts system that reports a payment received or a payment due. Both can start a workflow.',
    auth: { scheme: 'hmac_sha256', header: 'x-signature', encoding: 'hex', prefix: '' },
    notes: ['Shape assumed: {"event":"payment_succeeded","order_id":"","amount":"","currency":""}. Card numbers must never be sent; the platform does not accept them.'],
    rules: [
      { id: 'received', name: 'Payment received', event: 'payment.received', eventName: 'payment_succeeded', when: { source: 'body', key: 'event', equals: 'payment_succeeded' }, eventId: { source: 'body', key: 'id' }, occurredAt: { from: 'paid_at' }, fields: [
        { to: 'order_id', from: 'order_id', transform: 'string', required: true }, { to: 'amount', from: 'amount', transform: 'number', required: true }, { to: 'currency', from: 'currency' }, { to: 'method', from: 'method' }, { to: 'reference', from: 'reference', transform: 'string' }] },
      { id: 'due', name: 'Payment due', event: 'payment.due', eventName: 'payment_due', when: { source: 'body', key: 'event', equals: 'payment_due' }, eventId: { source: 'body', key: 'id' }, fields: [
        { to: 'order_id', from: 'order_id', transform: 'string' }, { to: 'amount', from: 'amount', transform: 'number', required: true }, { to: 'currency', from: 'currency' }, { to: 'due_at', from: 'due_at', transform: 'datetime', required: true },
        { to: 'customer.name', from: 'customer.name', required: true }, { to: 'customer.phone', from: 'customer.phone', required: true }, BN] },
    ],
    outboundRules: [],
    samples: [{ label: 'Payment received', headers: {}, body: { id: 'pay-31', event: 'payment_succeeded', order_id: 'ORD-10001', amount: '1200', currency: 'BDT', method: 'mobile_wallet', reference: 'TX-99', paid_at: '2026-12-15T10:20:00Z' } }],
  },
  {
    id: 'shipping_generic', label: 'Courier or shipping system', category: 'shipping', direction: 'both', verified: true,
    summary: 'A courier that reports pick-up, out for delivery and delivered. Out for delivery can start a delivery confirmation call.',
    auth: { scheme: 'hmac_sha256', header: 'x-signature', encoding: 'hex', prefix: '' },
    notes: ['Shape assumed: {"event":"out_for_delivery","order_id":"","tracking_id":"","carrier":""}. Change the paths to match your courier.'],
    rules: [
      { id: 'picked-up', name: 'Picked up', event: 'shipment.shipped', eventName: 'picked_up', when: { source: 'body', key: 'event', equals: 'picked_up' }, eventId: { source: 'body', key: 'id' }, fields: [{ to: 'order_id', from: 'order_id', transform: 'string', required: true }, { to: 'tracking_id', from: 'tracking_id', transform: 'string' }, { to: 'carrier', from: 'carrier' }] },
      { id: 'out-for-delivery', name: 'Out for delivery', event: 'shipment.out_for_delivery', eventName: 'out_for_delivery', when: { source: 'body', key: 'event', equals: 'out_for_delivery' }, eventId: { source: 'body', key: 'id' }, fields: [{ to: 'order_id', from: 'order_id', transform: 'string', required: true }, { to: 'tracking_id', from: 'tracking_id', transform: 'string' }, { to: 'carrier', from: 'carrier' }] },
      { id: 'delivered', name: 'Delivered', event: 'order.delivered', eventName: 'delivered', when: { source: 'body', key: 'event', equals: 'delivered' }, eventId: { source: 'body', key: 'id' }, fields: [{ to: 'order_id', from: 'order_id', transform: 'string', required: true }] },
    ],
    outboundRules: [],
    samples: [{ label: 'Out for delivery', headers: {}, body: { id: 'ship-8', event: 'out_for_delivery', order_id: 'ORD-10001', tracking_id: 'TRK-778', carrier: 'Courier X' } }],
  },
  {
    id: 'team_chat', label: 'Team chat notices', category: 'chat', direction: 'outbound', verified: true,
    summary: 'Sends a short notice to a team chat tool that accepts a JSON {"text": "..."} request when a call fails, a customer asks to cancel or asks for an agent.',
    auth: { scheme: 'bearer', header: 'authorization', encoding: 'hex', prefix: '' },
    notes: ['Paste the incoming webhook address of your chat tool as the destination. Most chat tools keep the secret inside the address, so choose "none" for the destination login.'],
    rules: [],
    outboundRules: [{ id: 'attention', name: 'Needs attention', events: ['call.failed', 'order.cancellation_requested', 'agent.requested'], body: { text: 'EZ Calling AI: {{event.type}} for order {{data.order_id}}' } }],
    samples: [],
  },
]);

export const profileById = (id) => CONNECTOR_PROFILES.find((p) => p.id === id) ?? null;
