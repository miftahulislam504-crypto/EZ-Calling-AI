import { DECISIVE_OUTCOMES } from '../../common/platform.mjs';
import { inWindow, localParts, parseHm, startOfLocalDayMs } from '../../common/time-zone.mjs';

const DAY_MS = 86_400_000;
export const FACT_PURPOSES = Object.freeze(['order_confirmation', 'workflow_call']);
const KEYED = new Set(['confirm', 'agent', 'cancel_request']);

/**
 * The shared data layer of the insight views (plan 13.2, 13.3). It reads calls, attempts, the usage ledger, orders and customers once and turns
 * them into one flat record per call ("a fact"), so every report counts the same way: a call is answered when any attempt was answered, decided when
 * its final outcome is one of the decisive ones, and its cost is what the usage ledger holds for it. Nothing here writes.
 * Test calls are never included. Phone numbers never leave this file: facts carry ids and numbers only.
 */
export function createFactsBuilder(core) {
  const { db, clock, services } = core;

  const ruleMatches = (item, rule) => {
    const text = String(rule.field === 'sku' ? item.sku : item.name ?? '').toLowerCase();
    const needle = String(rule.value).toLowerCase();
    if (!text || !needle) return false;
    return rule.op === 'equals' ? text === needle : rule.op === 'contains' ? text.includes(needle) : text.startsWith(needle);
  };

  /** Product groups of a workspace that are still in use, each with its rules. */
  const groupsOf = (businessId) => db.table('product_groups').find((g) => g.business_id === businessId && !g.archived_at).sort((a, b) => a.name.localeCompare(b.name));

  /** The ids of the groups an order belongs to: one match of any rule on any item is enough, and an order can belong to several groups. */
  const groupIdsOf = (groups, items) => {
    const out = new Set();
    for (const g of groups) if ((items ?? []).some((it) => (g.rules ?? []).some((r) => ruleMatches(it, r)))) out.add(g.id);
    return out;
  };

  /** Local hours of the day in which the contact policy allows a call: quiet hours and working hours applied. Holidays are dates, so they are not part of an hour. */
  function allowedHours(businessId) {
    const p = services.contactPolicy.effective(businessId);
    const quietStart = parseHm(p.quietStart); const quietEnd = parseHm(p.quietEnd);
    const wStart = parseHm(p.workingStart) ?? 0; const wEnd = parseHm(p.workingEnd) ?? 1440;
    const out = [];
    for (let h = 0; h < 24; h += 1) {
      const first = h * 60; const last = h * 60 + 59;
      const quiet = quietStart !== null && quietEnd !== null && (inWindow(first, quietStart, quietEnd) || inWindow(last, quietStart, quietEnd));
      const worked = !p.workingHoursEnabled || (first >= wStart && last < wEnd);
      if (!quiet && worked) out.push(h);
    }
    return out;
  }

  /**
   * One record per call created in the last `days` days (local calendar days, today included), for one environment.
   * @param {{ businessId: string, environment: string, days: number, purposes?: readonly string[], sinceMs?: number }} input
   */
  function build({ businessId, environment, days, purposes = FACT_PURPOSES, sinceMs }) {
    const tz = services.businesses.get(businessId).timezone;
    const nowMs = clock.nowMs();
    const fromMs = sinceMs ?? startOfLocalDayMs(nowMs, tz) - (days - 1) * DAY_MS;
    const fromIso = new Date(fromMs).toISOString();
    const calls = db.table('calls').find((c) => c.business_id === businessId && c.environment === environment && purposes.includes(c.purpose) && c.created_at >= fromIso);
    const ids = new Set(calls.map((c) => c.id));
    const attemptsBy = new Map(); const costBy = new Map(); const secondsBy = new Map(); const costByAttempt = new Map();
    for (const a of db.table('call_attempts').find((x) => x.business_id === businessId && ids.has(x.call_id))) { const list = attemptsBy.get(a.call_id) ?? []; list.push(a); attemptsBy.set(a.call_id, list); }
    let currency = null;
    for (const r of db.table('usage_records').find((x) => x.business_id === businessId && x.environment === environment && ids.has(x.call_id))) {
      costBy.set(r.call_id, (costBy.get(r.call_id) ?? 0) + (r.cost_minor ?? 0)); currency ??= r.currency ?? null;
      if (r.attempt_id) costByAttempt.set(r.attempt_id, (costByAttempt.get(r.attempt_id) ?? 0) + (r.cost_minor ?? 0));
      if (r.kind === 'connected_seconds') secondsBy.set(r.call_id, (secondsBy.get(r.call_id) ?? 0) + (r.quantity ?? 0));
    }
    const orderRows = db.table('orders').find((o) => o.business_id === businessId && o.environment === environment);
    const orders = new Map(orderRows.map((o) => [o.id, o]));
    const customers = new Map(db.table('customers').find((c) => c.business_id === businessId).map((c) => [c.id, c]));
    const groups = groupsOf(businessId);

    const facts = calls.map((c) => {
      const order = c.order_id ? orders.get(c.order_id) ?? null : null;
      const customer = c.customer_id ? customers.get(c.customer_id) ?? null : null;
      const attempts = (attemptsBy.get(c.id) ?? []).filter((a) => a.submit_state !== 'rejected' && a.ended_at).sort((a, b) => a.attempt_no - b.attempt_no).map((a) => {
        const startMs = Date.parse(a.started_at ?? a.created_at); const p = localParts(startMs, tz);
        return {
          no: a.attempt_no, startMs, endMs: Date.parse(a.ended_at), hour: Math.floor(p.minutesOfDay / 60), weekday: p.weekday, dateKey: p.dateKey,
          answered: a.provider_outcome === 'answered', response: a.customer_response, seconds: a.duration_seconds ?? 0, accountId: a.provider_account_id, costMinor: costByAttempt.get(a.id) ?? 0,
        };
      });
      const items = order?.items ?? c.snapshot?.order?.items ?? [];
      return {
        id: c.id, campaignId: c.campaign_id, orderId: c.order_id, customerId: c.customer_id, purpose: c.purpose, createdAt: c.created_at, createdMs: Date.parse(c.created_at),
        completedMs: c.completed_at ? Date.parse(c.completed_at) : null, outcome: c.final_outcome ?? null, open: !c.final_outcome,
        attempts, dialled: attempts.length > 0, answered: attempts.some((a) => a.answered), keyed: attempts.some((a) => KEYED.has(a.response)),
        decided: DECISIVE_OUTCOMES.includes(c.final_outcome), confirmed: c.final_outcome === 'confirmed', cancellationRequested: c.final_outcome === 'cancellation_requested',
        agent: ['agent_transferred', 'agent_callback'].includes(c.final_outcome), unreached: ['unreached', 'no_response'].includes(c.final_outcome),
        costMinor: costBy.get(c.id) ?? 0, connectedSeconds: secondsBy.get(c.id) ?? 0,
        valueMinor: order ? Number(order.total_minor) || 0 : null, orderCurrency: order?.currency ?? null,
        items: items.map((it) => ({ name: it.name, sku: it.sku ?? null, quantity: it.quantity })), groupIds: groupIdsOf(groups, items),
        hasOwnWindow: Boolean(customer?.preferred_window_start && customer?.preferred_window_end),
      };
    });
    const inWindowOrders = orderRows.filter((o) => o.created_at >= fromIso);
    return { businessId, environment, timeZone: tz, fromMs, fromIso, days, nowMs, facts, orders: inWindowOrders, orderById: orders, customers, groups, ledgerCurrency: currency };
  }

  return { build, allowedHours, groupsOf, groupIdsOf, ruleMatches };
}
