import { AppError, aiAgent, newId } from '../../common/platform.mjs';

const { AI_TOOLS, orderDigits, validateToolCall, verifyOrderDigits } = aiAgent;

/** Orders in these states may still be cancelled or changed by a person; a refund is only asked for after delivery. A policy check, never a promise. */
const REQUESTABLE = { cancellation_request: ['PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'PROCESSING'], address_change: ['PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'PROCESSING'], refund_request: ['DELIVERED'] };
const TICKET_TITLES = { general: 'General question', delivery_issue: 'Delivery problem', payment_issue: 'Payment problem', complaint: 'Complaint', cancellation_request: 'Cancellation request', refund_request: 'Refund request', address_change: 'Address change request' };

/**
 * The six backend tools of the AI agent (plan 5.3). This is the only code that touches business data on the agent's behalf, and it works on the
 * customer of this call only: the model never chooses which customer or which table. Every call is checked against the allowlist, run, and written to
 * ai_tool_calls (append-only) so a conversation can be audited step by step.
 */
export function createAiToolsService(core) {
  const { db, clock, services } = core;
  const orders = db.table('orders'); const events = db.table('external_events'); const toolCalls = db.table('ai_tool_calls');
  const now = () => clock.now().toISOString();

  const major = (minor) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));
  const factsOf = (o) => ({ number: `#${orderDigits(o.external_order_id) || o.external_order_id}`, status: o.status, items: (Array.isArray(o.items) ? o.items : []).map((i) => ({ name: String(i.name ?? ''), quantity: Number(i.quantity ?? 1) })), total: major(o.total_minor), currency: o.currency });

  /** Orders that belong to the person on this call: the order the workflow is about, and the others placed from the same phone number in the same environment. */
  function customerOrders(call) {
    const bound = call.order_id ? services.orders.get(call.business_id, call.order_id) : null;
    const others = orders.find((o) => o.business_id === call.business_id && o.environment === call.environment && o.customer_phone === call.phone);
    const list = [...(bound ? [bound] : []), ...others.filter((o) => o.id !== bound?.id)];
    return { bound, list };
  }

  function pickOrder(call, st, orderRef) {
    const { bound, list } = customerOrders(call);
    const ref = String(orderRef ?? '').replace(/\D/g, '');
    if (ref.length >= 4) return list.find((o) => orderDigits(o.external_order_id).endsWith(ref)) ?? null;
    if (st.orderId) return list.find((o) => o.id === st.orderId) ?? bound ?? null;
    return bound ?? (list.length === 1 ? list[0] : null);
  }

  function paymentOf(o) {
    const rows = events.find((e) => e.business_id === o.business_id && e.environment === o.environment && e.external_entity_id === o.external_order_id && ['payment.received', 'payment.due'].includes(e.event_type)).sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)));
    const latest = rows[0];
    if (!latest) return { state: 'unknown' };
    const d = latest.payload?.data ?? latest.payload ?? {};
    return latest.event_type === 'payment.received' ? { state: 'received', amount: Number.isFinite(Number(d.amount)) ? String(d.amount) : null } : { state: 'due', dueAt: d.due_at ?? null };
  }

  const service = {
    allowed: (name) => Boolean(AI_TOOLS[name]),

    /** Check the spoken digits against this customer's orders. On a match the conversation is bound to that order. */
    verifyIdentity({ call, digits, length }) {
      const { bound, list } = customerOrders(call);
      const candidates = bound ? [bound] : list;
      if (!candidates.length) return { ok: false, reason: 'no_orders' };
      for (const o of candidates) if (verifyOrderDigits(digits, o.external_order_id, { length }).ok) return { ok: true, orderId: o.id };
      return { ok: false, reason: String(digits).replace(/\D/g, '').length < length ? 'too_few_digits' : 'mismatch' };
    },

    /** The order a conversation can already talk about, without asking anything (is there one at all?). */
    hasOrder: (call) => customerOrders(call).list.length > 0,
    orderOf: (call, st) => pickOrder(call, st, null),

    /** May the cancel, refund or address-change request be recorded for this order? */
    requestable(category, order) { return Boolean(order) && (REQUESTABLE[category] ?? []).includes(order.status); },

    /**
     * Run one tool. Nothing here trusts the model: arguments were validated, and a read tool only sees this customer's orders.
     * @returns {Promise<{ status: 'executed' | 'refused' | 'failed', result: any, reason?: string, orderId?: string }>}
     */
    async execute({ conv, call, st, name, args, seq, confirmedSeq = null, utterance = '' }) {
      const checked = validateToolCall({ name, args });
      // This table is never edited, so it must not hold what the customer said: the text of a ticket summary lives on the ticket (which has its own erasure), and only its length is kept here.
      const safeArgs = () => { if (!checked.ok) return {}; const a = { ...checked.args }; if (typeof a.summary === 'string') a.summary = `[${a.summary.length} characters, kept on the ticket]`; return a; };
      const record = (status, result, reason = null) => toolCalls.insert({ id: newId(), business_id: conv.business_id, conversation_id: conv.id, seq, tool: String(name).slice(0, 40), args: safeArgs(), status, reason, result, confirmed_seq: confirmedSeq, created_at: now() });
      if (!checked.ok) { record('refused', {}, checked.problems.join('; ').slice(0, 200)); return { status: 'refused', result: {}, reason: 'invalid_call' }; }
      try {
        if (['get_order_summary', 'get_delivery_status', 'get_payment_status'].includes(name)) {
          if (!st.verified) { record('refused', {}, 'identity_not_verified'); return { status: 'refused', result: {}, reason: 'identity_not_verified' }; }
          const o = pickOrder(call, st, checked.args.order_ref);
          if (!o) { record('executed', { found: false }); return { status: 'executed', result: { notFound: true } }; }
          const facts = { order: factsOf(o) };
          if (name === 'get_payment_status') facts.payment = paymentOf(o);
          record('executed', { found: true, orderId: o.id, status: o.status });
          return { status: 'executed', result: facts, orderId: o.id };
        }
        if (name === 'create_callback_request') {
          const dueAtMs = clock.nowMs() + (checked.args.in_minutes ?? 60) * 60_000;
          const reason = checked.args.reason === 'agent_unavailable' ? 'agent_unavailable' : 'customer_request';
          const made = services.calls.createCallbackFor({ callId: call.id, reason, dueAtMs });
          record('executed', { callbackId: made?.callback?.id ?? null, existing: Boolean(made?.existing), requestedReason: checked.args.reason });
          return { status: 'executed', result: { callbackId: made?.callback?.id ?? null } };
        }
        if (name === 'create_support_ticket') {
          const category = checked.args.category; const order = pickOrder(call, st, null);
          const note = String(checked.args.summary || utterance).slice(0, 300);
          const t = services.tickets.create({ businessId: call.business_id, environment: call.environment, callId: call.id, orderId: order?.id ?? call.order_id ?? null, customerId: call.customer_id ?? null, title: `AI assistant: ${TICKET_TITLES[category]}`, description: `${note}\n\nRecorded by the AI assistant during call ${call.id}. Nothing was changed on the order.`, priority: category === 'complaint' ? 'high' : 'normal', source: 'ai_agent' });
          record('executed', { ticketId: t.id, category });
          return { status: 'executed', result: { ticketId: t.id } };
        }
        if (name === 'request_human_transfer') { record('executed', { reason: checked.args.reason }); return { status: 'executed', result: { handoff: checked.args.reason } }; }
      } catch (error) {
        record('failed', {}, String(error.message ?? error).slice(0, 200));
        return { status: 'failed', result: {}, reason: 'tool_error' };
      }
      throw new AppError('INTERNAL', 'Unhandled tool');
    },

    /** Record that the model asked for something the server will not do (an unknown tool, a tool the intent does not allow). */
    refuse({ conv, seq, name, reason }) {
      toolCalls.insert({ id: newId(), business_id: conv.business_id, conversation_id: conv.id, seq, tool: String(name ?? 'unknown').slice(0, 40), args: {}, status: 'refused', reason: String(reason).slice(0, 200), result: {}, confirmed_seq: null, created_at: now() });
    },
    forConversation: (businessId, conversationId) => toolCalls.find((t) => t.business_id === businessId && t.conversation_id === conversationId).sort((a, b) => a.seq - b.seq || a.created_at.localeCompare(b.created_at)),
  };
  return service;
}
