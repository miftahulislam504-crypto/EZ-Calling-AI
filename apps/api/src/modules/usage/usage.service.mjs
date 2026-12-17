import { newId } from '../../common/platform.mjs';
import { localParts, startOfLocalDayMs } from '../../common/time-zone.mjs';

const DAY_MS = 86_400_000;

/**
 * Usage ledger and basic reports (plan sections 2.1, 13.1, 14). The ledger is append-only: one row per attempt for the attempt itself and one for
 * the connected time. Cost is an estimate from the provider account's rates until the provider reports the real charge.
 */
export function createUsageService(core) {
  const { db, clock, services } = core;
  const ledger = db.table('usage_records');
  const calls = db.table('calls');
  const attempts = db.table('call_attempts');
  const now = () => clock.now().toISOString();

  const service = {
    /** Write the ledger rows for an ended attempt. Runs inside a transaction and is safe to repeat (one row per attempt and kind). */
    recordAttempt({ call, attempt, account, seconds, answered, providerCostMinor = null }) {
      const stamp = now();
      const fee = account?.attempt_fee_minor ?? 0;
      const increment = Math.max(account?.billing_increment_seconds ?? 60, 1);
      const billable = answered && seconds > 0 ? Math.ceil(seconds / increment) * increment : 0;
      const estimated = Math.round((billable / 60) * (account?.rate_per_minute_minor ?? 0));
      const connectedCost = answered ? (providerCostMinor ?? estimated) : 0;
      const source = providerCostMinor !== null ? 'provider' : 'estimated';
      const base = { business_id: call.business_id, environment: call.environment, call_id: call.id, attempt_id: attempt.id, provider_account_id: account?.id ?? null, currency: account?.currency ?? 'BDT', cost_source: source, occurred_at: stamp, created_at: stamp };
      if (!ledger.findOne((r) => r.attempt_id === attempt.id && r.kind === 'call_attempt')) ledger.insert({ id: newId(), ...base, kind: 'call_attempt', quantity: 1, cost_minor: fee });
      if (answered && !ledger.findOne((r) => r.attempt_id === attempt.id && r.kind === 'connected_seconds')) ledger.insert({ id: newId(), ...base, kind: 'connected_seconds', quantity: seconds, cost_minor: connectedCost });
      return { costMinor: fee + connectedCost, costSource: source };
    },

    spentSince(businessId, environment, sinceMs) {
      const since = new Date(sinceMs).toISOString();
      return ledger.find((r) => r.business_id === businessId && r.environment === environment && r.occurred_at >= since).reduce((sum, r) => sum + r.cost_minor, 0);
    },

    /** Usage for a period: totals, by day, and today's spend against the daily budget. */
    usage({ businessId, environment, days = 14 }) {
      const business = services.businesses.get(businessId);
      const tz = business.timezone;
      const todayStart = startOfLocalDayMs(clock.nowMs(), tz);
      const fromMs = todayStart - (days - 1) * DAY_MS;
      const rows = ledger.find((r) => r.business_id === businessId && r.environment === environment && Date.parse(r.occurred_at) >= fromMs);
      const byDay = new Map();
      for (let i = 0; i < days; i += 1) byDay.set(localParts(fromMs + i * DAY_MS + 12 * 3_600_000, tz).dateKey, { date: localParts(fromMs + i * DAY_MS + 12 * 3_600_000, tz).dateKey, attempts: 0, connectedSeconds: 0, costMinor: 0 });
      for (const r of rows) {
        const day = byDay.get(localParts(Date.parse(r.occurred_at), tz).dateKey);
        if (!day) continue;
        day.costMinor += r.cost_minor;
        if (r.kind === 'call_attempt') day.attempts += r.quantity; else day.connectedSeconds += r.quantity;
      }
      const policy = services.contactPolicy.effective(businessId);
      const spentToday = service.spentSince(businessId, environment, todayStart);
      const totals = [...byDay.values()].reduce((t, d) => ({ attempts: t.attempts + d.attempts, connectedSeconds: t.connectedSeconds + d.connectedSeconds, costMinor: t.costMinor + d.costMinor }), { attempts: 0, connectedSeconds: 0, costMinor: 0 });
      return { environment, days, currency: 'BDT', totals: { ...totals, connectedMinutes: Math.round((totals.connectedSeconds / 60) * 10) / 10 }, byDay: [...byDay.values()], today: { spentMinor: spentToday, dailyBudgetMinor: policy.dailyBudgetMinor, budgetUsedShare: policy.dailyBudgetMinor ? Math.min(spentToday / policy.dailyBudgetMinor, 1) : null }, note: 'Costs are estimates from the rates on each provider account until provider invoices are reconciled' };
    },

    /** Operational report for a period (plan section 13.1, the basic set). Test calls are not counted. */
    callReport({ businessId, environment, days = 7 }) {
      const tz = services.businesses.get(businessId).timezone;
      const fromMs = startOfLocalDayMs(clock.nowMs(), tz) - (days - 1) * DAY_MS;
      const fromIso = new Date(fromMs).toISOString();
      const callRows = calls.find((c) => c.business_id === businessId && c.environment === environment && c.purpose === 'order_confirmation' && c.created_at >= fromIso);
      const ids = new Set(callRows.map((c) => c.id));
      const att = attempts.find((a) => ids.has(a.call_id) && a.submit_state !== 'rejected');
      const ended = att.filter((a) => a.ended_at);
      const answered = ended.filter((a) => a.provider_outcome === 'answered');
      const share = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : null);
      const finished = callRows.filter((c) => c.final_outcome);
      const count = (outcome) => finished.filter((c) => c.final_outcome === outcome).length;
      const cost = att.reduce((s, a) => s + (a.cost_minor ?? 0), 0);
      const confirmedCalls = callRows.filter((c) => c.final_outcome === 'confirmed');
      const confirmedCost = confirmedCalls.reduce((s, c) => s + att.filter((a) => a.call_id === c.id).reduce((x, a) => x + (a.cost_minor ?? 0), 0), 0);
      const outcomes = (key) => ended.filter((a) => a.provider_outcome === key).length;
      const byDay = new Map();
      for (let i = 0; i < days; i += 1) { const key = localParts(fromMs + i * DAY_MS + 12 * 3_600_000, tz).dateKey; byDay.set(key, { date: key, attempts: 0, answered: 0, confirmed: 0 }); }
      for (const a of att) { const d = byDay.get(localParts(Date.parse(a.created_at), tz).dateKey); if (d) { d.attempts += 1; if (a.provider_outcome === 'answered') d.answered += 1; } }
      for (const c of confirmedCalls) { const d = byDay.get(localParts(Date.parse(c.completed_at ?? c.created_at), tz).dateKey); if (d) d.confirmed += 1; }
      const byAccount = new Map();
      for (const a of att) { const r = byAccount.get(a.provider_account_id) ?? { providerAccountId: a.provider_account_id, label: services.providers.getById(a.provider_account_id)?.label ?? 'Removed account', attempts: 0, answered: 0 }; r.attempts += 1; if (a.provider_outcome === 'answered') r.answered += 1; byAccount.set(a.provider_account_id, r); }
      return {
        environment, days, from: fromIso,
        totals: { calls: callRows.length, finished: finished.length, attempts: att.length, answeredAttempts: answered.length, confirmed: count('confirmed'), cancellationRequested: count('cancellation_requested'), agentTransferred: count('agent_transferred'), agentCallback: count('agent_callback'), unreached: count('unreached'), noResponse: count('no_response'), needsReview: callRows.filter((c) => c.review_reason).length, stillOpen: callRows.length - finished.length },
        rates: {
          answerRate: share(answered.length, ended.length), confirmationRate: share(count('confirmed'), finished.length), cancellationRequestRate: share(count('cancellation_requested'), finished.length), agentTransferRate: share(count('agent_transferred') + count('agent_callback'), finished.length),
          noAnswerRate: share(outcomes('no_answer'), ended.length), failureRate: share(outcomes('failed') + outcomes('rejected') + outcomes('invalid_number'), ended.length), busyRate: share(outcomes('busy'), ended.length),
        },
        averages: { callDurationSeconds: answered.length ? Math.round(answered.reduce((s, a) => s + (a.duration_seconds ?? 0), 0) / answered.length) : null, attemptsPerCall: callRows.length ? Math.round((att.length / callRows.length) * 100) / 100 : null },
        cost: { totalMinor: cost, perAttemptMinor: att.length ? Math.round(cost / att.length) : null, perConfirmedOrderMinor: confirmedCalls.length ? Math.round(confirmedCost / confirmedCalls.length) : null, currency: 'BDT' },
        byDay: [...byDay.values()], byProvider: [...byAccount.values()],
      };
    },
  };
  return service;
}
