import { startOfLocalDayMs, localParts } from '../../common/time-zone.mjs';

const DAY_MS = 86_400_000;

/**
 * The cost dashboard (Phase 4): where the money goes. Everything is built from the immutable usage ledger and the call attempts, so the numbers
 * agree with the Usage page. Costs are estimates from each provider account's rates until provider invoices are reconciled.
 */
export function createCostsService(core) {
  const { db, clock, services } = core;
  const share = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : null);

  const service = {
    report({ businessId, environment, days = 14 }) {
      const tz = services.businesses.get(businessId).timezone;
      const todayStart = startOfLocalDayMs(clock.nowMs(), tz);
      const fromMs = todayStart - (days - 1) * DAY_MS;
      const ledger = db.table('usage_records').find((r) => r.business_id === businessId && r.environment === environment && Date.parse(r.occurred_at) >= fromMs);
      const attempts = new Map(db.table('call_attempts').find((a) => a.business_id === businessId).map((a) => [a.id, a]));
      const callsById = new Map(db.table('calls').find((c) => c.business_id === businessId && c.environment === environment).map((c) => [c.id, c]));
      const policy = services.contactPolicy.effective(businessId);
      const total = ledger.reduce((s, r) => s + r.cost_minor, 0);
      const connectedSeconds = ledger.filter((r) => r.kind === 'connected_seconds').reduce((s, r) => s + r.quantity, 0);
      const attemptCount = ledger.filter((r) => r.kind === 'call_attempt').length;

      const byProvider = new Map();
      const byCampaign = new Map();
      const byCall = new Map();
      for (const r of ledger) {
        const p = byProvider.get(r.provider_account_id) ?? { accountId: r.provider_account_id, label: services.providers.getById(r.provider_account_id)?.label ?? 'Removed account', attempts: 0, connectedSeconds: 0, costMinor: 0 };
        p.costMinor += r.cost_minor; if (r.kind === 'call_attempt') p.attempts += 1; if (r.kind === 'connected_seconds') p.connectedSeconds += r.quantity; byProvider.set(r.provider_account_id, p);
        const call = callsById.get(r.call_id);
        const key = call?.campaign_id ?? 'none';
        const c = byCampaign.get(key) ?? { campaignId: call?.campaign_id ?? null, name: call ? services.campaigns.get(businessId, call.campaign_id)?.name ?? 'Removed campaign' : 'No campaign', attempts: 0, costMinor: 0, calls: new Set(), confirmed: new Set() };
        c.costMinor += r.cost_minor; if (r.kind === 'call_attempt') c.attempts += 1; c.calls.add(r.call_id); if (call?.final_outcome === 'confirmed') c.confirmed.add(r.call_id); byCampaign.set(key, c);
        const k = byCall.get(r.call_id) ?? { callId: r.call_id, externalOrderId: call?.snapshot?.order?.externalId ?? null, costMinor: 0, seconds: 0, attempts: 0 };
        k.costMinor += r.cost_minor; if (r.kind === 'connected_seconds') k.seconds += r.quantity; if (r.kind === 'call_attempt') k.attempts += 1; byCall.set(r.call_id, k);
      }

      const byDay = new Map();
      for (let i = 0; i < days; i += 1) { const key = localParts(fromMs + i * DAY_MS + 12 * 3_600_000, tz).dateKey; byDay.set(key, { date: key, attempts: 0, connectedSeconds: 0, costMinor: 0 }); }
      const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, attempts: 0, costMinor: 0 }));
      for (const r of ledger) {
        const parts = localParts(Date.parse(r.occurred_at), tz);
        const d = byDay.get(parts.dateKey); if (d) { d.costMinor += r.cost_minor; if (r.kind === 'call_attempt') d.attempts += 1; if (r.kind === 'connected_seconds') d.connectedSeconds += r.quantity; }
        if (Date.parse(r.occurred_at) >= todayStart) { const h = hours[Math.floor(parts.minutesOfDay / 60)]; h.costMinor += r.cost_minor; if (r.kind === 'call_attempt') h.attempts += 1; }
      }
      const monthStart = (() => { const p = localParts(clock.nowMs(), tz); return startOfLocalDayMs(clock.nowMs(), tz) - (Number(p.dateKey.slice(8, 10)) - 1) * DAY_MS; })();
      const monthRows = db.table('usage_records').find((r) => r.business_id === businessId && r.environment === environment && Date.parse(r.occurred_at) >= monthStart);
      const spentToday = ledger.filter((r) => Date.parse(r.occurred_at) >= todayStart).reduce((s, r) => s + r.cost_minor, 0);
      const finishedCalls = [...callsById.values()].filter((c) => c.purpose === 'order_confirmation' && c.final_outcome);
      const confirmed = finishedCalls.filter((c) => c.final_outcome === 'confirmed' && c.created_at >= new Date(fromMs).toISOString());
      const answeredAttempts = [...attempts.values()].filter((a) => a.provider_outcome === 'answered' && a.created_at >= new Date(fromMs).toISOString() && callsById.has(a.call_id));
      const confirmedCost = confirmed.reduce((s, c) => s + (byCall.get(c.id)?.costMinor ?? 0), 0);
      const nonZeroDays = [...byDay.values()].filter((d) => d.costMinor > 0);

      return {
        environment, days, currency: 'BDT',
        totals: { costMinor: total, attempts: attemptCount, connectedMinutes: Math.round((connectedSeconds / 60) * 10) / 10, costPerAttemptMinor: attemptCount ? Math.round(total / attemptCount) : null, costPerConnectedMinuteMinor: connectedSeconds ? Math.round(total / (connectedSeconds / 60)) : null, costPerAnsweredCallMinor: answeredAttempts.length ? Math.round(total / answeredAttempts.length) : null, costPerConfirmedOrderMinor: confirmed.length ? Math.round(confirmedCost / confirmed.length) : null },
        budget: { dailyBudgetMinor: policy.dailyBudgetMinor, spentTodayMinor: spentToday, usedShare: policy.dailyBudgetMinor ? Math.min(spentToday / policy.dailyBudgetMinor, 1) : null, remainingMinor: policy.dailyBudgetMinor ? Math.max(policy.dailyBudgetMinor - spentToday, 0) : null, monthToDateMinor: monthRows.reduce((s, r) => s + r.cost_minor, 0), averagePerSpendDayMinor: nonZeroDays.length ? Math.round(nonZeroDays.reduce((s, d) => s + d.costMinor, 0) / nonZeroDays.length) : null },
        byDay: [...byDay.values()],
        todayByHour: hours,
        byProvider: [...byProvider.values()].map((p) => ({ ...p, costPerAttemptMinor: p.attempts ? Math.round(p.costMinor / p.attempts) : null, costPerMinuteMinor: p.connectedSeconds ? Math.round(p.costMinor / (p.connectedSeconds / 60)) : null })).sort((a, b) => b.costMinor - a.costMinor),
        byCampaign: [...byCampaign.values()].map((c) => ({ campaignId: c.campaignId, name: c.name, attempts: c.attempts, calls: c.calls.size, costMinor: c.costMinor, confirmed: c.confirmed.size, costPerConfirmedOrderMinor: c.confirmed.size ? Math.round([...c.confirmed].reduce((s, id) => s + (byCall.get(id)?.costMinor ?? 0), 0) / c.confirmed.size) : null })).sort((a, b) => b.costMinor - a.costMinor),
        topCalls: [...byCall.values()].sort((a, b) => b.costMinor - a.costMinor).slice(0, 10),
        spendIncidents: services.alerts.list(businessId, { status: 'active' }).items.filter((i) => ['abnormal_spend', 'budget_threshold'].includes(i.ruleId)),
        note: 'Costs are estimates from the rates on each provider account until provider invoices are reconciled. Quantities come from the immutable usage ledger.',
      };
    },
  };
  void share;
  return service;
}
