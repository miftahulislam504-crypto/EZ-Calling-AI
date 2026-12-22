import { NODE_TYPES, WORKFLOW_SCHEMA_VERSION, WORKFLOW_TEMPLATES, autoLayout, languageKit, marketKit, templateByKey } from '../../common/platform.mjs';

// The platform's own listings: every template of the library, plus three more built from them. They are built by code, so a listing and its template can never differ.
// The Order confirmation listing carries wording for English and the three regional varieties (the same wording as the Voice Studio packs).

const CATEGORY_OF = { 'Order confirmation': 'order_confirmation', 'Payment reminder': 'payments', 'Payment received': 'payments', 'Delivery confirmation': 'delivery', 'Delivery feedback': 'delivery', 'Appointment reminder': 'appointments', 'Booking confirmation': 'appointments', 'Service follow-up': 'feedback', 'Abandoned checkout': 'marketing', 'Customer callback': 'support' };

const N = (id, type, config = {}, label) => ({ id, type, label: label ?? NODE_TYPES[type].label, config: type === 'trigger' ? config : { ...NODE_TYPES[type].defaults(), ...config }, position: { x: 0, y: 0 } });
const E = (from, handle, to) => ({ from, handle, to });
const build = (nodes, edges) => autoLayout({ schemaVersion: WORKFLOW_SCHEMA_VERSION, settings: {}, nodes, edges });
const OPEN = '{greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি।';

/** Put wording for other languages into the boxes of a definition. `byNode` maps a box id to { language: text }. */
function withTranslations(definition, byNode) {
  const out = structuredClone(definition);
  for (const node of out.nodes) if (byNode[node.id]) node.config.translations = { ...byNode[node.id] };
  return out;
}

const modify = (definition, fn) => { const d = structuredClone(definition); fn(d); return autoLayout(d); };
const setNode = (d, id, patch) => { const n = d.nodes.find((x) => x.id === id); n.config = { ...n.config, ...patch }; return n; };

const orderShippedNotice = () => build([
  N('start', 'trigger', { trigger: 'api_event', eventType: 'shipment.shipped' }, 'Order shipped'),
  N('dial', 'place_call', {}, 'Call the customer'),
  N('notice', 'voice_prompt', { text: `${OPEN} আপনার অর্ডার নম্বর {order_number} পাঠানো হয়েছে। শীঘ্রই এটি আপনার কাছে পৌঁছাবে। ধন্যবাদ।` }, 'Tell the customer'),
  N('hangup', 'end_call', { goodbye: '' }, 'Hang up'), N('done', 'end', { outcome: 'completed' }, 'Notice delivered'),
  N('retry', 'retry', { target: 'dial', maxRetries: 1, gapMinutes: 60, busyGapMinutes: 30 }, 'Try again later'), N('done_unreached', 'end', { outcome: 'unreached' }, 'Not reached'),
], [E('start', 'next', 'dial'), E('dial', 'answered', 'notice'), E('dial', 'no_answer', 'retry'), E('dial', 'busy', 'retry'), E('dial', 'failed', 'retry'), E('notice', 'next', 'hangup'), E('hangup', 'next', 'done'), E('retry', 'exhausted', 'done_unreached')]);

const confirmationWithSms = () => modify(templateByKey('order_confirmation').build(), (d) => {
  d.nodes.push(N('sms', 'send_message', { channel: 'sms', templateId: '' }, 'Send a text message'));
  d.edges = d.edges.filter((e) => !(e.from === 'retry' && e.handle === 'exhausted'));
  d.edges.push(E('retry', 'exhausted', 'sms'), E('sms', 'sent', 'done_unreached'), E('sms', 'failed', 'alert'), E('sms', 'blocked', 'alert'));
});

const paymentOverdue = () => modify(templateByKey('payment_reminder').build(), (d) => {
  setNode(d, 'start', { offsetMinutes: 1440 });
  setNode(d, 'intro', { text: `${OPEN} আপনার {due_amount} পরিশোধের তারিখ ছিল {due_date}। আমরা এখনো পরিশোধ পাইনি।` });
});

/** Settings an installer may change while installing. */
const PARAMS = Object.freeze({
  order_confirmation: [
    { id: 'wait_minutes', label: 'Minutes to wait after a new order', type: 'integer', nodeId: 'hold', path: 'minutes', min: 5, max: 1440, nodeLabel: 'Wait {value} minutes' },
    { id: 'extra_attempts', label: 'Extra call attempts when nobody answers', type: 'integer', nodeId: 'retry', path: 'maxRetries', min: 0, max: 5 },
    { id: 'gap_minutes', label: 'Minutes between attempts', type: 'integer', nodeId: 'retry', path: 'gapMinutes', min: 5, max: 720 },
  ],
  'order-confirmation-sms-fallback': [
    { id: 'wait_minutes', label: 'Minutes to wait after a new order', type: 'integer', nodeId: 'hold', path: 'minutes', min: 5, max: 1440, nodeLabel: 'Wait {value} minutes' },
    { id: 'extra_attempts', label: 'Extra call attempts before the text message', type: 'integer', nodeId: 'retry', path: 'maxRetries', min: 0, max: 5 },
  ],
  'payment-overdue-followup': [{ id: 'days_after', label: 'Minutes after the due time to call', type: 'integer', nodeId: 'start', path: 'offsetMinutes', min: 60, max: 43200 }],
});

const shortText = (t, n = 200) => (t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}.`);

/** @returns {{ slug: string, kind: 'workflow', title: string, summary: string, description: string, category: string, tags: string[], languages: string[], purpose: string, definition: any, parameters: any[], changelog: string }[]} */
export function officialListings() {
  /** @type {any[]} */
  const list = [];
  for (const t of WORKFLOW_TEMPLATES) {
    const slug = t.key.replace(/_/g, '-'); let definition = t.build(); let languages = ['bn'];
    if (t.key === 'order_confirmation') { definition = withTranslations(definition, languageKit.orderConfirmationTranslations()); languages = ['bn', 'en', 'syl', 'ctg', 'rkt']; }
    list.push({ slug, kind: 'workflow', title: t.name, summary: shortText(t.description), description: `${t.description}${t.requires?.length ? ` Needs: ${t.requires.join(', ')}.` : ''}`, category: CATEGORY_OF[t.useCase] ?? 'other', tags: marketKit.normalizeTags([...t.useCase.split(/\s+/), 'official']), languages, purpose: t.purpose, definition, parameters: PARAMS[t.key] ?? [], changelog: 'First release in the marketplace' });
  }
  const extra = (slug, title, summary, description, category, tags, purpose, definition) => list.push({ slug, kind: 'workflow', title, summary, description, category, tags, languages: ['bn'], purpose, definition, parameters: PARAMS[slug] ?? [], changelog: 'First release in the marketplace' });
  extra('order-shipped-notice', 'Order shipped notice', 'Calls the customer when an order is shipped, says it is on its way and hangs up. One more try an hour later if nobody answers.', 'A short transactional notice with no keypad menu. It starts when your website sends shipment.shipped.', 'delivery', ['shipping', 'notice', 'official'], 'transactional', orderShippedNotice());
  extra('order-confirmation-sms-fallback', 'Order confirmation with text message fallback', 'The order confirmation call, and when the customer cannot be reached after the last attempt, an approved text message.', 'Choose one of your approved SMS templates when you install. Without it the workflow cannot be published.', 'order_confirmation', ['order', 'sms', 'fallback', 'official'], 'transactional', confirmationWithSms());
  extra('payment-overdue-followup', 'Payment overdue follow-up', 'Calls a day after a payment was due, says the amount and the missed date and lets the customer promise to pay or speak to an agent.', 'Starts from the payment.due event, with the call a day after the due time. Change the delay while installing.', 'payments', ['payment', 'overdue', 'official'], 'transactional', paymentOverdue());
  return list;
}
