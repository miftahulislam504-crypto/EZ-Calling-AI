// The AI tool allowlist (plan section 5.3). The agent may call exactly these six backend tools and nothing else. It cannot query a database or call
// an arbitrary API. Every call is validated here and again where it is executed: unknown tools, unknown arguments and wrong types are refused.
// Which order a tool looks at is never an argument the model can choose freely: the conversation is bound to one customer, and an order reference
// is only ever resolved among that customer's own orders.

export const HANDOFF_REASONS = Object.freeze(['customer_request', 'low_confidence', 'unknown_question', 'complaint', 'identity_failed', 'repeated_misunderstanding', 'consequential_request', 'limit_reached', 'safety', 'ai_unavailable']);
export const CALLBACK_REASONS = Object.freeze(['customer_request', 'agent_unavailable', 'question_needs_person', 'billing_question', 'delivery_question']);
export const TICKET_CATEGORIES = Object.freeze(['general', 'delivery_issue', 'payment_issue', 'complaint', 'cancellation_request', 'refund_request', 'address_change']);

/** Requests that change something for the customer. The agent never carries them out: it records a request after an explicit yes, and a person decides. */
export const CONSEQUENTIAL_CATEGORIES = Object.freeze(['cancellation_request', 'refund_request', 'address_change']);

/**
 * @typedef {{ name: string, description: string, params: Record<string, { type: 'string' | 'integer' | 'enum', required?: boolean, max?: number, min?: number, values?: readonly string[] }>, needsIdentity: boolean, readOnly: boolean }} ToolSpec
 * @type {Readonly<Record<string, ToolSpec>>}
 */
export const AI_TOOLS = Object.freeze({
  get_order_summary: { name: 'get_order_summary', description: 'Items, quantity and total of one of the customer\'s own orders.', params: { order_ref: { type: 'string', max: 24 } }, needsIdentity: true, readOnly: true },
  get_delivery_status: { name: 'get_delivery_status', description: 'Where one of the customer\'s own orders is in its lifecycle.', params: { order_ref: { type: 'string', max: 24 } }, needsIdentity: true, readOnly: true },
  get_payment_status: { name: 'get_payment_status', description: 'Amount and payment state of one of the customer\'s own orders.', params: { order_ref: { type: 'string', max: 24 } }, needsIdentity: true, readOnly: true },
  create_callback_request: { name: 'create_callback_request', description: 'Ask a person to call the customer back.', params: { reason: { type: 'enum', values: CALLBACK_REASONS, required: true }, in_minutes: { type: 'integer', min: 15, max: 10080 } }, needsIdentity: false, readOnly: false },
  create_support_ticket: { name: 'create_support_ticket', description: 'Open a support ticket for the team.', params: { category: { type: 'enum', values: TICKET_CATEGORIES, required: true }, summary: { type: 'string', max: 300, required: true } }, needsIdentity: false, readOnly: false },
  request_human_transfer: { name: 'request_human_transfer', description: 'Hand the call to a person now.', params: { reason: { type: 'enum', values: HANDOFF_REASONS, required: true } }, needsIdentity: false, readOnly: false },
});
export const AI_TOOL_NAMES = Object.freeze(Object.keys(AI_TOOLS));

/**
 * Validate one proposed tool call.
 * @param {{ name?: unknown, args?: unknown }} call
 * @returns {{ ok: boolean, problems: string[], name: string | null, args: Record<string, any> }}
 */
export function validateToolCall(call) {
  const problems = [];
  const name = typeof call?.name === 'string' ? call.name : null;
  const spec = name ? AI_TOOLS[name] : null;
  if (!spec) return { ok: false, problems: [`unknown tool ${String(name)}`], name, args: {} };
  const raw = call.args ?? {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, problems: ['arguments must be an object'], name, args: {} };
  const args = {};
  for (const key of Object.keys(raw)) if (!spec.params[key]) problems.push(`unknown argument ${key}`);
  for (const [key, def] of Object.entries(spec.params)) {
    const value = raw[key];
    if (value === undefined || value === null) { if (def.required) problems.push(`${key} is required`); continue; }
    if (def.type === 'string') { if (typeof value !== 'string' || (def.max && value.length > def.max)) problems.push(`${key} must be text of at most ${def.max} characters`); else args[key] = value.trim(); }
    else if (def.type === 'integer') { if (!Number.isInteger(value) || value < def.min || value > def.max) problems.push(`${key} must be a whole number from ${def.min} to ${def.max}`); else args[key] = value; }
    else if (def.type === 'enum') { if (!def.values.includes(value)) problems.push(`${key} must be one of ${def.values.join(', ')}`); else args[key] = value; }
  }
  return { ok: problems.length === 0, problems, name, args };
}

export const toolNeedsIdentity = (name) => Boolean(AI_TOOLS[name]?.needsIdentity);
/** A ticket about cancelling, refunding or changing the address needs the customer's explicit yes first. */
export const toolNeedsConfirmation = (name, args = {}) => name === 'create_support_ticket' && CONSEQUENTIAL_CATEGORIES.includes(args.category);
