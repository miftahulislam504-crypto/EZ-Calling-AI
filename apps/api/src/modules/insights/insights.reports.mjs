import { INSIGHT_LIMITS, analyticsKit } from '../../common/platform.mjs';

const { wilson, twoProportionTest, median, attemptYield, confidenceLabel } = analyticsKit;
const round = (x, p = 3) => (Number.isFinite(x) ? Math.round(x * 10 ** p) / 10 ** p : null);
const ratio = (n, d) => (d > 0 ? round(n / d) : null);
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

/** A rate with its sample and a 95 percent interval, the shape every view uses for a share. */
const rate = (successes, n) => { const w = wilson(successes, n); return { successes, n, rate: w.rate, low: w.low, high: w.high }; };

/** The numbers every cut shares: how many calls, how many were answered, decided, confirmed, and what they cost. */
function tally(facts) {
  const t = { calls: facts.length, dialled: 0, answered: 0, keyed: 0, decided: 0, confirmed: 0, cancellationRequested: 0, agent: 0, unreached: 0, open: 0, costMinor: 0, attempts: 0 };
  for (const f of facts) {
    if (f.dialled) t.dialled += 1; if (f.answered) t.answered += 1; if (f.keyed) t.keyed += 1; if (f.decided) t.decided += 1; if (f.confirmed) t.confirmed += 1;
    if (f.cancellationRequested) t.cancellationRequested += 1; if (f.agent) t.agent += 1; if (f.unreached) t.unreached += 1; if (f.open) t.open += 1;
    t.costMinor += f.costMinor; t.attempts += f.attempts.length;
  }
  return t;
}
const withRates = (t) => ({
  ...t, answerRate: rate(t.answered, t.dialled), decisionRate: rate(t.decided, t.answered), confirmationRate: rate(t.confirmed, t.answered), cancellationRate: rate(t.cancellationRequested, t.answered),
  costPerConfirmedMinor: t.confirmed ? Math.round(t.costMinor / t.confirmed) : null, confidence: confidenceLabel(t.answered),
});

/** The shared reports of plan 13.2. Each takes the output of the facts builder and returns plain data. */
export function createReports(core, factsBuilder) {
  const { db, services } = core;

  const funnel = (data, { purpose = 'order_confirmation' } = {}) => {
    const facts = purpose === 'all' ? data.facts : data.facts.filter((f) => f.purpose === purpose);
    const ordersBased = purpose === 'order_confirmation';
    const callOrderIds = new Set(facts.filter((f) => f.orderId).map((f) => f.orderId));
    const stages = [];
    const push = (key, label, count) => stages.push({ key, label, count, shareOfPrevious: stages.length ? ratio(count, stages[stages.length - 1].count) : null, shareOfFirst: stages.length ? ratio(count, stages[0].count) : null });
    let notCalled = null;
    if (ordersBased) {
      const orders = data.orders;
      push('orders', 'Orders received', orders.length);
      const unplanned = orders.filter((o) => !callOrderIds.has(o.id));
      notCalled = {
        total: unplanned.length,
        invalidPhone: unplanned.filter((o) => o.phone_status !== 'valid').length,
        cancelledBeforeCall: unplanned.filter((o) => o.phone_status === 'valid' && ['CANCELLED', 'CANCELLATION_REQUESTED'].includes(o.status)).length,
        other: unplanned.filter((o) => o.phone_status === 'valid' && !['CANCELLED', 'CANCELLATION_REQUESTED'].includes(o.status)).length,
      };
      const inWindowIds = new Set(orders.map((o) => o.id));
      push('planned', 'A call was planned', new Set(facts.filter((f) => inWindowIds.has(f.orderId)).map((f) => f.orderId)).size);
    } else push('planned', 'Calls planned', facts.length);
    push('dialled', 'Dialled at least once', facts.filter((f) => f.dialled).length);
    push('answered', 'Answered', facts.filter((f) => f.answered).length);
    push('keyed', 'Pressed a key', facts.filter((f) => f.keyed).length);
    push('decided', 'Reached a decision', facts.filter((f) => f.decided).length);
    push('confirmed', 'Confirmed', facts.filter((f) => f.confirmed).length);
    const decisionMinutes = facts.filter((f) => f.decided && f.completedMs).map((f) => Math.max(Math.round((f.completedMs - f.createdMs) / 60_000), 0));
    const confirmMinutes = facts.filter((f) => f.confirmed && f.completedMs).map((f) => Math.max(Math.round((f.completedMs - f.createdMs) / 60_000), 0));
    const t = tally(facts);
    return {
      purpose, stages, notCalled,
      branches: { confirmed: t.confirmed, cancellationRequested: t.cancellationRequested, agent: t.agent, unreached: t.unreached, stopped: facts.filter((f) => ['stopped', 'blocked', 'cancelled', 'needs_review', 'fallback_played'].includes(f.outcome)).length, open: t.open },
      minutes: { medianToDecision: median(decisionMinutes), medianToConfirmation: median(confirmMinutes) },
      totals: withRates(t),
    };
  };

  const products = (data, { top = 20 } = {}) => {
    const byProduct = new Map();
    for (const f of data.facts) {
      const seen = new Set();
      for (const it of f.items) {
        const key = (it.sku || it.name || '').trim(); if (!key || seen.has(key)) continue; seen.add(key);
        const r = byProduct.get(key) ?? { key, name: it.name, sku: it.sku, facts: [] }; r.facts.push(f); byProduct.set(key, r);
      }
    }
    const productRows = [...byProduct.values()].map((r) => ({ key: r.key, name: r.name, sku: r.sku, ...withRates(tally(r.facts)) })).sort((a, b) => b.calls - a.calls).slice(0, top);
    const groups = data.groups.map((g) => {
      const mine = data.facts.filter((f) => f.groupIds.has(g.id));
      return { id: g.id, name: g.name, ...withRates(tally(mine)) };
    });
    const inAnyGroup = data.facts.filter((f) => f.groupIds.size > 0).length;
    const other = data.facts.filter((f) => f.groupIds.size === 0 && f.items.length > 0);
    return { products: productRows, groups, other: data.groups.length ? { name: 'Other products', ...withRates(tally(other)) } : null, groupedCalls: inAnyGroup, note: 'A call counts once in every product or group it contains, so the rows add up to more than the number of calls.' };
  };

  /** Weekday by hour: how many attempts, how many answered, how many confirmed. Customers who asked for their own time window are left out, because their time was chosen, not tested. */
  const contactTime = (data, { allowedHours }) => {
    const cells = new Map(); const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, attempts: 0, answered: 0, confirmed: 0 }));
    let excluded = 0;
    for (const f of data.facts) {
      if (f.hasOwnWindow) { excluded += f.attempts.length; continue; }
      for (const a of f.attempts) {
        const key = `${a.weekday}:${a.hour}`; const c = cells.get(key) ?? { weekday: a.weekday, hour: a.hour, attempts: 0, answered: 0, confirmed: 0 };
        c.attempts += 1; hours[a.hour].attempts += 1;
        if (a.answered) { c.answered += 1; hours[a.hour].answered += 1; }
        if (a.response === 'confirm') { c.confirmed += 1; hours[a.hour].confirmed += 1; }
        cells.set(key, c);
      }
    }
    const heat = [...cells.values()].map((c) => ({ ...c, answerRate: ratio(c.answered, c.attempts), confirmationRate: ratio(c.confirmed, c.answered), confidence: confidenceLabel(c.attempts, { medium: 10, high: 30 }) }));
    const byWeekday = WEEKDAYS.map((d) => { const mine = heat.filter((c) => c.weekday === d); const a = mine.reduce((s, c) => s + c.attempts, 0); const n = mine.reduce((s, c) => s + c.answered, 0); const k = mine.reduce((s, c) => s + c.confirmed, 0); return { weekday: d, attempts: a, answered: n, confirmed: k, answerRate: rate(n, a) }; });
    return { hours: hours.map((h) => ({ ...h, answerRate: rate(h.answered, h.attempts), confirmationRate: ratio(h.confirmed, h.answered) })), heat, byWeekday, allowedHours, excludedAttempts: excluded, note: excluded ? 'Attempts made inside a customer\'s own preferred window are left out of this view.' : null };
  };

  const segments = (data) => {
    const rows = db.table('workflow_segments').find((s) => s.business_id === data.businessId).sort((a, b) => a.name.localeCompare(b.name)).map((s) => {
      const mine = data.facts.filter((f) => {
        const customer = f.customerId ? data.customers.get(f.customerId) : null;
        return customer && !String(customer.phone).startsWith('erased:') && services.workflows.segmentMatches(data.businessId, customer, s.rule);
      });
      return { id: s.id, name: s.name, ...withRates(tally(mine)) };
    });
    return { overall: withRates(tally(data.facts)), segments: rows, note: 'Segments are evaluated as the customers are today, so a customer who moved between segments counts in the segment they are in now.' };
  };

  const retries = (data, { minGapMinutes = 0, minSample = INSIGHT_LIMITS.minSampleRetryGap } = {}) => {
    const byNo = new Map(); const gapRows = [];
    for (const f of data.facts) {
      let decidedOn = null;
      if (f.decided && f.attempts.length) decidedOn = ([...f.attempts].reverse().find((a) => a.answered) ?? f.attempts[f.attempts.length - 1]).no;
      f.attempts.forEach((a, i) => {
        const r = byNo.get(a.no) ?? { attemptNo: a.no, attempts: 0, answered: 0, decided: 0, costMinor: 0 };
        r.attempts += 1; r.costMinor += a.costMinor; if (a.answered) r.answered += 1; if (decidedOn === a.no) r.decided += 1; byNo.set(a.no, r);
        if (i > 0) gapRows.push({ gapMinutes: Math.max(Math.round((a.startMs - f.attempts[i - 1].endMs) / 60_000), 0), answered: a.answered, decided: decidedOn === a.no });
      });
    }
    const table = [...byNo.values()].sort((a, b) => a.attemptNo - b.attemptNo);
    return {
      byAttempt: table.map((r) => ({ ...r, answerRate: rate(r.answered, r.attempts), decisionRate: ratio(r.decided, r.attempts) })),
      yield: attemptYield({ byAttempt: table }),
      gaps: analyticsKit.retryGapAdvice({ rows: gapRows, minGapMinutes, minSample }),
    };
  };

  /** Return on calling where the revenue data can be trusted. It says what it could not trust instead of printing a doubtful number. */
  const roi = (data) => {
    const byCampaign = new Map();
    for (const f of data.facts) { const r = byCampaign.get(f.campaignId) ?? []; r.push(f); byCampaign.set(f.campaignId, r); }
    const withOrders = data.facts.filter((f) => f.orderId);
    const priced = withOrders.filter((f) => f.valueMinor > 0);
    const currencies = new Set(priced.map((f) => f.orderCurrency).filter(Boolean));
    const reasons = [];
    if (withOrders.length < INSIGHT_LIMITS.minOrdersForRoi) reasons.push(`Only ${withOrders.length} calls have an order; at least ${INSIGHT_LIMITS.minOrdersForRoi} are needed.`);
    if (withOrders.length && priced.length / withOrders.length < INSIGHT_LIMITS.minPricedShareForRoi) reasons.push('Too many orders have no amount.');
    if (currencies.size > 1) reasons.push('Orders use more than one currency.');
    if (currencies.size === 1 && data.ledgerCurrency && [...currencies][0] !== data.ledgerCurrency) reasons.push(`Orders are in ${[...currencies][0]} but calling costs are in ${data.ledgerCurrency}.`);
    const reliable = reasons.length === 0;
    const rows = [...byCampaign.entries()].map(([campaignId, mine]) => {
      const confirmedValue = mine.filter((f) => f.confirmed).reduce((s, f) => s + (f.valueMinor ?? 0), 0);
      const cancelValue = mine.filter((f) => f.cancellationRequested).reduce((s, f) => s + (f.valueMinor ?? 0), 0);
      const t = tally(mine);
      return {
        campaignId, name: services.campaigns.get(data.businessId, campaignId)?.name ?? 'Removed campaign', calls: t.calls, confirmed: t.confirmed, confirmedValueMinor: confirmedValue, cancellationRequestedValueMinor: cancelValue,
        costMinor: t.costMinor, costPerConfirmedMinor: t.confirmed ? Math.round(t.costMinor / t.confirmed) : null,
        returnMultiple: reliable && t.costMinor > 0 ? round(confirmedValue / t.costMinor, 1) : null,
      };
    }).sort((a, b) => b.confirmedValueMinor - a.confirmedValueMinor);
    const totalCost = rows.reduce((s, r) => s + r.costMinor, 0); const totalConfirmed = rows.reduce((s, r) => s + r.confirmedValueMinor, 0);
    return {
      reliable, reasons, currency: currencies.size === 1 ? [...currencies][0] : null, rows,
      totals: { calls: data.facts.length, confirmedValueMinor: totalConfirmed, costMinor: totalCost, returnMultiple: reliable && totalCost > 0 ? round(totalConfirmed / totalCost, 1) : null },
      note: 'Confirmed order value is the value of orders customers confirmed on a call. It is not extra revenue: some of these customers would have confirmed anyway, and the platform has no group of customers who were not called to compare with.',
    };
  };

  return { funnel, products, contactTime, segments, retries, roi, tally, withRates, rate };
}
