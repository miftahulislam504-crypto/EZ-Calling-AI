const DAY_MS = 86_400_000;

/** AI usage and estimated cost (plan section 14 and 5.4 "cost caps"). Cost is an estimate from configured rates until the providers' invoices are reconciled. */
export function createAiCostService(core, { agentSvc, tts }) {
  const { db, clock } = core;
  const convs = db.table('ai_conversations'); const usage = db.table('ai_usage_records');

  return {
    report({ businessId, environment, days = 14 }) {
      const nowMs = clock.nowMs(); const from = nowMs - (days - 1) * DAY_MS; const today = new Date(nowMs).toISOString().slice(0, 10);
      const agent = agentSvc.find(businessId, environment);
      const cfg = agent ? (agentSvc.version(agent.id, agent.config_version)?.config ?? agent.config) : null;
      const rows = convs.find((c) => c.business_id === businessId && c.environment === environment && Date.parse(c.started_at) >= from - (nowMs % DAY_MS));
      const byDay = new Map();
      for (let i = 0; i < days; i += 1) byDay.set(new Date(nowMs - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10), { day: null, conversations: 0, costMinor: 0, seconds: 0, handoffs: 0, resolved: 0 });
      for (const [day, v] of byDay) v.day = day;
      for (const c of rows) {
        const slot = byDay.get(c.started_at.slice(0, 10)); if (!slot || c.status === 'unavailable') continue;
        slot.conversations += 1; slot.costMinor += c.cost_minor; slot.seconds += c.duration_seconds ?? 0; slot.handoffs += c.result === 'handoff' ? 1 : 0; slot.resolved += c.resolved ? 1 : 0;
      }
      const kinds = {}; let totalCost = 0;
      for (const u of usage.find((x) => x.business_id === businessId && x.environment === environment && Date.parse(x.created_at) >= from - (nowMs % DAY_MS))) { kinds[u.kind] = kinds[u.kind] ?? { quantity: 0, costMinor: 0 }; kinds[u.kind].quantity += u.quantity; kinds[u.kind].costMinor += u.cost_minor; totalCost += u.cost_minor; }
      const resolved = rows.filter((c) => c.resolved).length;
      const todaySpent = byDay.get(today)?.costMinor ?? 0;
      const live = rows.filter((c) => c.status === 'active').reduce((n, c) => n + c.cost_minor, 0);
      return {
        environment, days, currency: 'BDT', estimated: true,
        today: { spentMinor: todaySpent + (byDay.get(today) ? live : 0), budgetMinor: cfg?.limits.dailyBudgetMinor ?? null, conversations: byDay.get(today)?.conversations ?? 0 },
        limits: cfg ? { maxCostMinor: cfg.limits.maxCostMinor, maxConcurrent: cfg.limits.maxConcurrent, maxTurns: cfg.limits.maxTurns, maxSeconds: cfg.limits.maxSeconds } : null,
        series: [...byDay.values()], byKind: kinds, totalCostMinor: totalCost, costPerResolutionMinor: resolved ? Math.round(totalCost / resolved) : null, audioCache: tts.stats(businessId),
      };
    },
  };
}
