// Workflow vocabulary (plan section 4.5): triggers, conditions, nodes and their limits. Only names and shapes live here; nothing in this package
// touches a database, a provider or the clock, so the same code runs the real engine, the simulator and the path explorer.

export const WORKFLOW_SCHEMA_VERSION = 1;

export const WORKFLOW_LIMITS = Object.freeze({
  maxNodes: 60, maxEdges: 120, maxSteps: 200, maxWaitDays: 90, maxRetries: 5, maxKeys: 9, maxTextLength: 600, maxLabelLength: 60,
  maxConditionDepth: 4, maxConditionLeaves: 20, maxPaths: 400, maxDefinitionBytes: 200_000,
});

/** Who gets the next free call slot when several calls are due at the same moment (plan section 9, campaign priority). */
export const CALL_PRIORITIES = Object.freeze(['high', 'normal', 'low']);
export const WORKFLOW_STATUSES = Object.freeze(['draft', 'active', 'paused', 'archived']);
export const WORKFLOW_PURPOSES = Object.freeze(['transactional', 'promotional']);
export const EXECUTION_STATUSES = Object.freeze(['RUNNING', 'WAITING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED']);
export const EXECUTION_TERMINAL = Object.freeze(['COMPLETED', 'FAILED', 'CANCELLED']);
export const STEP_STATUSES = Object.freeze(['completed', 'waiting', 'resumed', 'failed']);
export const NODE_ID_PATTERN = /^[a-z][a-z0-9_]{0,30}$/;
export const OUTCOME_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

export const ORDER_STATUS_VALUES = Object.freeze(['PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'PROCESSING', 'SHIPPED', 'DELIVERED']);
export const FINAL_CALL_OUTCOMES = Object.freeze(['confirmed', 'agent_transferred', 'agent_callback', 'cancellation_requested', 'unreached', 'no_response', 'stopped', 'blocked', 'cancelled', 'needs_review', 'fallback_played']);

// ---- triggers (plan 4.5 "Workflow Trigger")

/** @type {Readonly<Record<string, { label: string, description: string, available: boolean, subject: string, note?: string }>>} */
export const TRIGGER_TYPES = Object.freeze({
  api_event: { label: 'API event', description: 'Starts when your system sends a chosen event (for example an order, a booking or a payment).', available: true, subject: 'event' },
  order_status: { label: 'Order status change', description: 'Starts when an order moves into a chosen state.', available: true, subject: 'order' },
  schedule: { label: 'Scheduled date and time', description: 'Starts once at a date and time, or every day or week, for a chosen audience.', available: true, subject: 'audience' },
  payment_due: { label: 'Payment due date', description: 'Starts a set time before or after the due date sent with a payment.due event.', available: true, subject: 'event' },
  manual: { label: 'Manual dashboard action', description: 'Starts when a person chooses an order or a customer in the dashboard.', available: true, subject: 'manual' },
  inbound_webhook: { label: 'Inbound webhook from a connected system', description: 'Starts when a connector receives a request from a CRM, ERP, payment, courier or store system and maps it to the event name chosen here.', available: true, subject: 'event' },
});
export const SCHEDULE_MODES = Object.freeze(['once', 'daily', 'weekly']);

// ---- conditions (plan 4.5 "Workflow Conditions")

export const OPERATORS = Object.freeze({
  eq: { label: 'is', types: ['enum', 'text', 'number', 'bool'] },
  ne: { label: 'is not', types: ['enum', 'text', 'number'] },
  gt: { label: 'is more than', types: ['number'] },
  gte: { label: 'is at least', types: ['number'] },
  lt: { label: 'is less than', types: ['number'] },
  lte: { label: 'is at most', types: ['number'] },
  between: { label: 'is between', types: ['number'], arity: 2 },
  in: { label: 'is one of', types: ['enum', 'text'], arity: 'list' },
  not_in: { label: 'is none of', types: ['enum', 'text'], arity: 'list' },
  contains: { label: 'contains', types: ['text', 'text_list'] },
  not_contains: { label: 'does not contain', types: ['text', 'text_list'] },
  starts_with: { label: 'starts with', types: ['text'] },
  exists: { label: 'has a value', types: ['enum', 'text', 'number', 'text_list'], arity: 0 },
  is_true: { label: 'is yes', types: ['bool'], arity: 0 },
  is_false: { label: 'is no', types: ['bool'], arity: 0 },
  in_segment: { label: 'belongs to segment', types: ['segment'] },
  not_in_segment: { label: 'does not belong to segment', types: ['segment'] },
});

/** @type {readonly { id: string, label: string, group: string, type: string, options?: readonly string[], unit?: string, hint?: string }[]} */
export const CONDITION_FIELDS = Object.freeze([
  { id: 'order.status', label: 'Order status', group: 'Order', type: 'enum', options: ORDER_STATUS_VALUES },
  { id: 'order.total', label: 'Order value', group: 'Order', type: 'number', unit: 'major currency units', hint: 'For example 1200 means 1,200 BDT' },
  { id: 'order.item_count', label: 'Number of items', group: 'Order', type: 'number' },
  { id: 'order.item_names', label: 'Product names', group: 'Order', type: 'text_list', hint: 'Matches when any item name contains the text' },
  { id: 'order.age_minutes', label: 'Minutes since the order was placed', group: 'Order', type: 'number' },
  { id: 'customer.language', label: 'Customer language', group: 'Customer', type: 'enum', options: ['bn', 'en'] },
  { id: 'customer.consent_transactional', label: 'Consent for service calls', group: 'Customer', type: 'bool' },
  { id: 'customer.consent_promotional', label: 'Consent for promotional contact', group: 'Customer', type: 'bool' },
  { id: 'customer.suppressed', label: 'Customer is on the do-not-call list', group: 'Customer', type: 'bool' },
  { id: 'customer.order_count', label: 'Orders from this customer', group: 'Customer', type: 'number' },
  { id: 'customer.segment', label: 'Customer segment', group: 'Customer', type: 'segment' },
  { id: 'contact.in_window', label: 'Inside the calling window', group: 'Contact policy', type: 'bool', hint: 'Quiet hours, working hours, holidays and the customer preferred time' },
  { id: 'business.is_open', label: 'Business is open now', group: 'Contact policy', type: 'bool' },
  { id: 'time.hour', label: 'Hour of day (business time zone)', group: 'Time', type: 'number' },
  { id: 'time.weekday', label: 'Day of week (0 is Sunday)', group: 'Time', type: 'number' },
  { id: 'previous_call.outcome', label: 'Outcome of the previous call to this customer', group: 'Calls', type: 'enum', options: FINAL_CALL_OUTCOMES },
  { id: 'run.call_attempts', label: 'Calls placed in this run (dial attempts)', group: 'Calls', type: 'number' },
  { id: 'run.retries', label: 'Retries used in this run', group: 'Calls', type: 'number' },
  { id: 'run.last_key', label: 'Last key the customer pressed', group: 'Calls', type: 'text' },
  { id: 'agents.available_count', label: 'Agents available now', group: 'Agents', type: 'number' },
  { id: 'event.amount', label: 'Event amount', group: 'Event data', type: 'number' },
  { id: 'event.status', label: 'Event status text', group: 'Event data', type: 'text' },
]);
export const EVENT_FIELD_PATTERN = /^event\.[a-z_][a-z0-9_.]{0,40}$/;
export const conditionFieldOf = (id) => CONDITION_FIELDS.find((f) => f.id === id) ?? (EVENT_FIELD_PATTERN.test(String(id)) ? { id, label: id, group: 'Event data', type: 'any' } : null);

// ---- variables available in spoken prompts, messages, tickets and notifications

export const WORKFLOW_VARIABLES = Object.freeze(['greeting', 'business_name', 'customer_name', 'order_number', 'item_summary', 'total_amount', 'due_amount', 'due_date', 'appointment_time', 'reference', 'callback_time']);
export const VARIABLE_HELP = Object.freeze({
  greeting: 'Opening greeting chosen for the workflow', business_name: 'Business name as spoken', customer_name: 'Customer name', order_number: 'Order number, spoken digit by digit',
  item_summary: 'Short list of ordered items', total_amount: 'Order total with currency', due_amount: 'Amount due (payment events)', due_date: 'Due date (payment events)',
  appointment_time: 'Appointment or booking time', reference: 'Booking, appointment or payment reference', callback_time: 'Time promised for a callback',
});

// ---- nodes (plan 4.5 "Workflow Actions" and "Visual Workflow Builder")

/**
 * leadsTo: where a handle may lead. outer = the part of the workflow outside a call; call = inside a live call; after_call = continues once the call has ended.
 * @typedef {{ id: string, label: string, required: boolean, leadsTo: string, implicit?: string }} Handle
 * @typedef {{ key: string, label: string, kind: string, required?: boolean, options?: readonly (string | { value: string, label: string })[], min?: number, max?: number, hint?: string, placeholder?: string, default?: any }} Field
 */

const keyHandles = (config) => [
  ...((config.keys ?? []).map((k) => ({ id: `key_${k.digit}`, label: `Key ${k.digit}${k.label ? `: ${k.label}` : ''}`, required: true, leadsTo: 'call' }))),
  { id: 'no_valid_input', label: 'No valid key', required: false, leadsTo: 'call', implicit: 'no_response' },
];

/** @type {Readonly<Record<string, { type: string, label: string, group: string, scope: 'outer' | 'call' | 'both', description: string, available: boolean, note?: string, handles: (config: any) => Handle[], defaults: () => any, fields: Field[] }>>} */
export const NODE_TYPES = Object.freeze({
  trigger: {
    type: 'trigger', label: 'Trigger', group: 'Start', scope: 'outer', available: true, description: 'How the workflow starts. Every workflow has exactly one.',
    handles: () => [{ id: 'next', label: 'Next', required: true, leadsTo: 'outer' }],
    defaults: () => ({ trigger: 'api_event', eventType: 'order.created' }),
    fields: [],
  },
  condition: {
    type: 'condition', label: 'Condition', group: 'Logic', scope: 'both', available: true, description: 'Choose between two paths by looking at the order, the customer, the time or earlier calls.',
    handles: () => [{ id: 'true', label: 'Yes', required: true, leadsTo: 'same' }, { id: 'false', label: 'No', required: true, leadsTo: 'same' }].map((h) => /** @type {any} */ (h)),
    defaults: () => ({ rule: { field: 'order.total', op: 'gte', value: 1000 } }),
    fields: [{ key: 'rule', label: 'Rule', kind: 'condition', required: true }],
  },
  wait: {
    type: 'wait', label: 'Wait', group: 'Logic', scope: 'outer', available: true, description: 'Pause the workflow for a delay, until a time of day, or until a time found in the event.',
    handles: () => [{ id: 'next', label: 'Then', required: true, leadsTo: 'outer' }],
    defaults: () => ({ mode: 'delay', minutes: 60 }),
    fields: [
      { key: 'mode', label: 'Wait', kind: 'select', required: true, options: [{ value: 'delay', label: 'For a delay' }, { value: 'until_time', label: 'Until a time of day' }, { value: 'until_field', label: 'Until a time from the event' }] },
      { key: 'minutes', label: 'Minutes', kind: 'number', min: 0, max: WORKFLOW_LIMITS.maxWaitDays * 1440, hint: 'For a delay. Up to 90 days.' },
      { key: 'time', label: 'Time of day', kind: 'text', placeholder: '09:00', hint: 'Business time zone, 24-hour clock' },
      { key: 'field', label: 'Event field', kind: 'text', placeholder: 'event.due_at', hint: 'A date and time sent with the event' },
      { key: 'offsetMinutes', label: 'Offset in minutes', kind: 'number', min: -WORKFLOW_LIMITS.maxWaitDays * 1440, max: WORKFLOW_LIMITS.maxWaitDays * 1440, hint: 'Negative waits until before that time' },
    ],
  },
  place_call: {
    type: 'place_call', label: 'Place voice call', group: 'Voice', scope: 'outer', available: true,
    description: 'Dial the customer. All contact rules apply before every attempt. Prompts and keys that follow run inside the live call.',
    handles: () => [
      { id: 'answered', label: 'Answered', required: true, leadsTo: 'call' },
      { id: 'no_answer', label: 'No answer', required: false, leadsTo: 'outer', implicit: 'unreached' },
      { id: 'busy', label: 'Busy', required: false, leadsTo: 'outer', implicit: 'unreached' },
      { id: 'failed', label: 'Failed', required: false, leadsTo: 'outer', implicit: 'unreached' },
      { id: 'blocked', label: 'Blocked by a rule', required: false, leadsTo: 'outer', implicit: 'blocked' },
      { id: 'dropped', label: 'Customer hung up early', required: false, leadsTo: 'outer', implicit: 'dropped' },
    ],
    defaults: () => ({ greeting: '', spokenName: '', callerId: '', providerAccountId: '', phoneField: '' }),
    fields: [
      { key: 'greeting', label: 'Opening greeting', kind: 'text', max: 60, hint: 'Leave empty to use the standard greeting' },
      { key: 'spokenName', label: 'Business name as spoken', kind: 'text', max: 80, hint: 'Leave empty to use the workspace name' },
      { key: 'callerId', label: 'Caller ID', kind: 'text', max: 32, hint: 'Leave empty to use the provider default' },
      { key: 'providerAccountId', label: 'Voice provider account', kind: 'provider', hint: 'Leave empty to use the default account of this environment' },
    ],
  },
  voice_prompt: {
    type: 'voice_prompt', label: 'Voice prompt', group: 'Voice', scope: 'call', available: true, description: 'Speak a Bangla message to the customer inside the call.',
    handles: () => [{ id: 'next', label: 'Next', required: true, leadsTo: 'call' }],
    defaults: () => ({ text: '{greeting}। আমরা {business_name} থেকে কল করছি।' }),
    fields: [{ key: 'text', label: 'What the customer hears (Bangla)', kind: 'textarea', required: true, max: WORKFLOW_LIMITS.maxTextLength, hint: 'You can use variables such as {customer_name}' }],
  },
  dtmf_input: {
    type: 'dtmf_input', label: 'Keypad input', group: 'Voice', scope: 'call', available: true, description: 'Ask a question and branch on the key the customer presses.',
    handles: keyHandles,
    defaults: () => ({ prompt: 'অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন।', keys: [{ digit: '1', label: 'Confirm' }, { digit: '2', label: 'Agent' }, { digit: '3', label: 'Cancel request' }], maxRepeats: 1, timeoutSeconds: 8 }),
    fields: [
      { key: 'prompt', label: 'Question the customer hears (Bangla)', kind: 'textarea', required: true, max: WORKFLOW_LIMITS.maxTextLength },
      { key: 'keys', label: 'Keys', kind: 'keys', required: true, hint: 'Each key becomes a path' },
      { key: 'maxRepeats', label: 'Repeat the question', kind: 'number', min: 0, max: 2, hint: 'Times to ask again after a wrong key or silence' },
      { key: 'timeoutSeconds', label: 'Seconds to wait for a key', kind: 'number', min: 3, max: 20 },
    ],
  },
  agent_transfer: {
    type: 'agent_transfer', label: 'Agent transfer', group: 'Voice', scope: 'call', available: true, description: 'Connect the customer to an available agent, then the fallback number, using the workspace routing policy.',
    handles: () => [
      { id: 'connected', label: 'Connected (continues after the call)', required: false, leadsTo: 'after_call', implicit: 'agent_transferred' },
      { id: 'failed', label: 'Nobody could take it', required: false, leadsTo: 'call', implicit: 'agent_callback' },
    ],
    defaults: () => ({ announce: 'অনুগ্রহ করে অপেক্ষা করুন। আপনাকে কাস্টমার কেয়ার প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে।', transferNumber: '' }),
    fields: [
      { key: 'announce', label: 'Said before transferring (Bangla)', kind: 'textarea', max: WORKFLOW_LIMITS.maxTextLength },
      { key: 'transferNumber', label: 'Customer care number', kind: 'text', max: 32, hint: 'Used after agents and the fallback number. Leave empty to rely on routing only.' },
    ],
  },
  ai_conversation: {
    type: 'ai_conversation', label: 'AI conversation', group: 'Voice', scope: 'call', available: true,
    description: 'A controlled AI conversation. It says it is automated, answers questions about the order and approved policies, and hands over to a person when it is unsure. It never confirms, cancels or refunds: those stay on the keypad or with a person.',
    handles: () => [
      { id: 'completed', label: 'Completed', required: true, leadsTo: 'call' },
      { id: 'handoff', label: 'Hand off to a person', required: true, leadsTo: 'call' },
      { id: 'unavailable', label: 'AI not available (falls back)', required: false, leadsTo: 'call' },
      { id: 'no_response', label: 'Customer said nothing', required: false, leadsTo: 'call', implicit: 'no_response' },
    ],
    defaults: () => ({ goal: 'order_support', maxTurns: 8, maxSeconds: 180 }),
    fields: [
      { key: 'goal', label: 'What the assistant may help with', kind: 'select', required: true, options: [{ value: 'order_support', label: 'Order, delivery, payment and approved policies' }, { value: 'faq_only', label: 'Approved policies only (no order details)' }] },
      { key: 'maxTurns', label: 'Most customer turns', kind: 'number', min: 2, max: 20, hint: 'After this many turns the call is handed to a person.' },
      { key: 'maxSeconds', label: 'Most seconds of conversation', kind: 'number', min: 30, max: 600, hint: 'After this long the call is handed to a person.' },
    ],
  },
  end_call: {
    type: 'end_call', label: 'End call', group: 'Voice', scope: 'call', available: true, description: 'Say goodbye and hang up. The workflow continues once the call has ended.',
    handles: () => [{ id: 'next', label: 'After the call', required: true, leadsTo: 'after_call' }],
    defaults: () => ({ goodbye: 'ধন্যবাদ। ভালো থাকবেন।' }),
    fields: [{ key: 'goodbye', label: 'Goodbye message (Bangla)', kind: 'textarea', max: WORKFLOW_LIMITS.maxTextLength }],
  },
  retry: {
    type: 'retry', label: 'Retry', group: 'Logic', scope: 'outer', available: true, description: 'Go back to a call node after a pause, a limited number of times.',
    handles: () => [{ id: 'exhausted', label: 'No retries left', required: true, leadsTo: 'outer' }],
    defaults: () => ({ target: '', maxRetries: 2, gapMinutes: 30, busyGapMinutes: 15 }),
    fields: [
      { key: 'target', label: 'Call node to try again', kind: 'node', required: true, hint: 'Must be a Place voice call node earlier in the flow' },
      { key: 'maxRetries', label: 'Retries', kind: 'number', min: 1, max: WORKFLOW_LIMITS.maxRetries },
      { key: 'gapMinutes', label: 'Minutes between tries', kind: 'number', min: 1, max: 1440 },
      { key: 'busyGapMinutes', label: 'Minutes after a busy line', kind: 'number', min: 1, max: 1440 },
    ],
  },
  send_message: {
    type: 'send_message', label: 'Send SMS or WhatsApp', group: 'Actions', scope: 'outer', available: true, description: 'Send an approved message template. Consent and contact rules apply.',
    handles: () => [{ id: 'sent', label: 'Sent', required: true, leadsTo: 'outer' }, { id: 'failed', label: 'Failed', required: false, leadsTo: 'outer', implicit: 'message_failed' }, { id: 'blocked', label: 'Blocked by a rule', required: false, leadsTo: 'outer', implicit: 'blocked' }],
    defaults: () => ({ channel: 'sms', templateId: '' }),
    fields: [
      { key: 'channel', label: 'Channel', kind: 'select', required: true, options: [{ value: 'sms', label: 'SMS' }, { value: 'whatsapp', label: 'WhatsApp' }] },
      { key: 'templateId', label: 'Approved template', kind: 'template', required: true },
    ],
  },
  update_order: {
    type: 'update_order', label: 'Update order', group: 'Actions', scope: 'outer', available: true, description: 'Move the order through its lifecycle. Your website is told through the signed webhook.',
    handles: () => [{ id: 'done', label: 'Done', required: true, leadsTo: 'outer' }, { id: 'failed', label: 'Not allowed from this state', required: false, leadsTo: 'outer', implicit: 'order_unchanged' }],
    defaults: () => ({ action: 'start_confirmation' }),
    fields: [{ key: 'action', label: 'Action', kind: 'select', required: true, options: [
      { value: 'start_confirmation', label: 'Start confirmation (order waits for the customer)' },
      { value: 'confirm', label: 'Record that the customer confirmed' },
      { value: 'request_cancellation', label: 'Record that the customer asked to cancel' },
    ] }],
  },
  update_customer: {
    type: 'update_customer', label: 'Update customer', group: 'Actions', scope: 'outer', available: true, description: 'Record that the customer asked not to be contacted again for this kind of call. Only possible after the customer pressed a key.',
    handles: () => [{ id: 'next', label: 'Next', required: true, leadsTo: 'outer' }],
    defaults: () => ({ action: 'opt_out' }),
    fields: [{ key: 'action', label: 'Action', kind: 'select', required: true, options: [{ value: 'opt_out', label: 'Stop future calls of this kind (opt-out)' }] }],
  },
  update_external: {
    type: 'update_external', label: 'Update external system', group: 'Actions', scope: 'outer', available: true, description: 'Send a signed webhook event to your website or CRM with the result so far.',
    handles: () => [{ id: 'next', label: 'Next', required: true, leadsTo: 'outer' }],
    defaults: () => ({ outcome: 'progress', fields: {} }),
    fields: [
      { key: 'outcome', label: 'Outcome label sent to your system', kind: 'text', required: true, placeholder: 'confirmed', hint: 'Lowercase letters, digits and underscores' },
      { key: 'fields', label: 'Extra fields', kind: 'pairs', hint: 'Up to 10 name and value pairs. Values can use variables.' },
    ],
  },
  create_ticket: {
    type: 'create_ticket', label: 'Create support ticket', group: 'Actions', scope: 'outer', available: true, description: 'Open a ticket for your team with the customer and order attached.',
    handles: () => [{ id: 'next', label: 'Next', required: true, leadsTo: 'outer' }],
    defaults: () => ({ title: 'Customer needs help with order {order_number}', description: '', priority: 'normal' }),
    fields: [
      { key: 'title', label: 'Title', kind: 'text', required: true, max: 120 },
      { key: 'description', label: 'Details', kind: 'textarea', max: 1000 },
      { key: 'priority', label: 'Priority', kind: 'select', options: ['low', 'normal', 'high', 'urgent'] },
    ],
  },
  schedule_callback: {
    type: 'schedule_callback', label: 'Schedule callback', group: 'Actions', scope: 'outer', available: true, description: 'Ask an agent to call the customer back at a set time.',
    handles: () => [{ id: 'next', label: 'Next', required: true, leadsTo: 'outer' }],
    defaults: () => ({ dueMinutes: 60 }),
    fields: [{ key: 'dueMinutes', label: 'Call back in (minutes)', kind: 'number', min: 5, max: 10_080 }],
  },
  notify_staff: {
    type: 'notify_staff', label: 'Notify business staff', group: 'Actions', scope: 'outer', available: true, description: 'Put a notice in the dashboard inbox of chosen roles, and optionally send an SMS or WhatsApp copy.',
    handles: () => [{ id: 'next', label: 'Next', required: true, leadsTo: 'outer' }],
    defaults: () => ({ title: 'Workflow needs attention', body: 'Order {order_number} needs a person to look at it.', severity: 'info', roles: ['business_owner', 'business_admin'], alsoSend: false }),
    fields: [
      { key: 'title', label: 'Title', kind: 'text', required: true, max: 120 },
      { key: 'body', label: 'Message', kind: 'textarea', max: 500 },
      { key: 'severity', label: 'Importance', kind: 'select', options: ['info', 'warning', 'critical'] },
      { key: 'roles', label: 'Who sees it', kind: 'roles', required: true },
      { key: 'alsoSend', label: 'Also send an SMS or WhatsApp copy to the staff numbers in notification settings', kind: 'bool' },
    ],
  },
  end: {
    type: 'end', label: 'End workflow', group: 'Start', scope: 'outer', available: true, description: 'Finish the workflow with a named outcome that appears in reports and in your webhook.',
    handles: () => [],
    defaults: () => ({ outcome: 'completed' }),
    fields: [{ key: 'outcome', label: 'Outcome', kind: 'text', required: true, placeholder: 'confirmed', hint: 'Lowercase letters, digits and underscores' }],
  },
});
export const NODE_TYPE_IDS = Object.freeze(Object.keys(NODE_TYPES));

/** Handles of a node, with condition handles resolved to the scope they live in. */
export function handlesOf(node, scope = 'outer') {
  const spec = NODE_TYPES[node.type];
  if (!spec) return [];
  return spec.handles(node.config ?? {}).map((h) => (h.leadsTo === 'same' ? { ...h, leadsTo: scope === 'call' ? 'call' : 'outer' } : h));
}

export const IMPLICIT_OUTCOMES = Object.freeze({ no_answer: 'unreached', busy: 'unreached', failed: 'unreached', blocked: 'blocked', dropped: 'dropped', no_valid_input: 'no_response', no_response: 'no_response' });
