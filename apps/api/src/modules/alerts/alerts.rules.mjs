import { startOfLocalDayMs } from '../../common/time-zone.mjs';

const MIN = 60_000;
const DAY_MS = 86_400_000;

/**
 * One function per alert rule (plan 16.2). Each returns the problems that exist right now as findings: { subject, severity, title, summary, data }.
 * A finding that stays true keeps its incident open; once it is no longer returned the incident resolves itself. Rules only read; they never change anything.
 */
export const ALERT_CHECKS = {
  provider_outage({ services, businessId, nowIso }) {
    return services.providers.list(businessId).filter((a) => a.status === 'active' && a.circuitOpenUntil && a.circuitOpenUntil > nowIso).map((a) => ({
      subject: a.id, severity: 'critical', title: `Provider "${a.label}" is not accepting calls`,
      summary: `Calls to this provider failed ${a.consecutiveFailures} times in a row, so new calls are held until ${a.circuitOpenUntil}.${a.lastError ? ` Last error: ${a.lastError}` : ''}`, data: { accountId: a.id, environment: a.environment },
    }));
  },

  call_failure_spike({ db, nowMs, businessId, params }) {
    const since = new Date(nowMs - params.windowMinutes * MIN).toISOString();
    const out = [];
    for (const environment of ['live', 'test']) {
      const rows = db.table('call_attempts').find((a) => a.business_id === businessId && a.created_at >= since && a.provider_outcome && db.table('calls').get(a.call_id)?.environment === environment);
      const failed = rows.filter((a) => ['failed', 'provider_error'].includes(a.provider_outcome)).length;
      if (rows.length >= params.minAttempts && failed / rows.length >= params.failureShare) {
        out.push({ subject: environment, severity: 'critical', title: `Many calls are failing (${environment})`, summary: `${failed} of the last ${rows.length} attempts in the past ${params.windowMinutes} minutes failed on the network or at the provider.`, data: { environment, failed, attempts: rows.length } });
      }
    }
    return out;
  },

  // Phase 6. A customer who asks for a person, or complains, is not a problem with the assistant; being handed over because it could not understand or had no answer is.
  ai_handoff_or_error_spike({ db, nowMs, businessId, params }) {
    const since = new Date(nowMs - params.windowMinutes * MIN).toISOString();
    const out = [];
    for (const environment of ['live', 'test']) {
      const rows = db.table('ai_conversations').find((c) => c.business_id === businessId && c.environment === environment && c.started_at >= since && c.status !== 'active' && !(c.status === 'unavailable' && c.handoff_reason !== 'ai_error'));
      if (rows.length < params.minConversations) continue;
      const unplanned = rows.filter((c) => c.status === 'handoff' && !['customer_request', 'complaint'].includes(c.handoff_reason)).length;
      const errors = rows.filter((c) => c.status === 'unavailable' && c.handoff_reason === 'ai_error').length;
      if (unplanned / rows.length >= params.handoffShare) out.push({ subject: `${environment}:handoff`, severity: 'warning', title: `The AI assistant is handing over many calls (${environment})`, summary: `${unplanned} of the last ${rows.length} AI conversations in the past ${params.windowMinutes} minutes were handed to a person because the assistant could not help. Check the approved knowledge, the speech quality and the AI conversations list.`, data: { environment, unplanned, conversations: rows.length } });
      if (errors / rows.length >= params.errorShare) out.push({ subject: `${environment}:error`, severity: 'warning', title: `The AI language model is failing (${environment})`, summary: `${errors} of the last ${rows.length} AI conversations in the past ${params.windowMinutes} minutes ended because the language model failed. Calls fell back to the keypad menu.`, data: { environment, errors, conversations: rows.length } });
    }
    return out;
  },

  queue_backlog({ services, businessId, params }) {
    const out = [];
    for (const environment of ['live', 'test']) {
      const q = services.calls.liveView(businessId, environment).queue;
      if (q.dueNow >= params.overdueCalls && q.oldestDueAgeSeconds >= params.overdueMinutes * 60) {
        out.push({ subject: environment, severity: 'warning', title: `Calls are due but not being dialed (${environment})`, summary: `${q.dueNow} calls are due now and the oldest has waited ${Math.round(q.oldestDueAgeSeconds / 60)} minutes. Check that the call worker is running and that concurrency and rate limits are not too low.`, data: { environment, dueNow: q.dueNow, oldestDueAgeSeconds: q.oldestDueAgeSeconds } });
      }
    }
    return out;
  },

  async low_provider_balance({ services, businessId, params }) {
    const out = [];
    for (const account of services.providers.list(businessId).filter((a) => a.status === 'active')) {
      let balance = null;
      try { const adapter = services.providers.adapterFor(services.providers.getById(account.id)); balance = typeof adapter.getBalance === 'function' ? await adapter.getBalance() : null; } catch { balance = null; }
      if (balance && Number.isFinite(balance.balanceMinor) && balance.balanceMinor <= params.thresholdMinor) {
        out.push({ subject: account.id, severity: 'critical', title: `Provider "${account.label}" balance is low`, summary: `The provider reports a balance of ${(balance.balanceMinor / 100).toFixed(2)} ${balance.currency ?? account.currency}. Calls stop when it reaches zero. Top it up.`, data: { accountId: account.id, balanceMinor: balance.balanceMinor } });
      }
    }
    return out;
  },

  abnormal_spend({ db, services, nowMs, businessId, params }) {
    const tz = services.businesses.get(businessId).timezone;
    const out = [];
    for (const environment of ['live', 'test']) {
      const { byDay } = services.usage.usage({ businessId, environment, days: 8 });
      const today = byDay[byDay.length - 1]; const before = byDay.slice(0, -1);
      const spendDays = before.filter((d) => d.costMinor > 0);
      if (!today || !spendDays.length || today.attempts < params.minAttempts || today.costMinor < params.minimumMinor) continue;
      const average = spendDays.reduce((s, d) => s + d.costMinor, 0) / spendDays.length;
      if (today.costMinor > params.multiplier * average) {
        out.push({ subject: environment, severity: 'warning', title: `Spending is far above normal (${environment})`, summary: `Today's spend is ${(today.costMinor / 100).toFixed(2)} BDT, about ${(today.costMinor / average).toFixed(1)} times the recent daily average of ${(average / 100).toFixed(2)} BDT.`, data: { environment, spentMinor: today.costMinor, averageMinor: Math.round(average) } });
      }
    }
    void db; void nowMs; void tz;
    return out;
  },

  budget_threshold({ services, nowMs, businessId, params }) {
    const policy = services.contactPolicy.effective(businessId);
    if (!policy.dailyBudgetMinor) return [];
    const tz = services.businesses.get(businessId).timezone;
    const out = [];
    for (const environment of ['live', 'test']) {
      const spent = services.usage.spentSince(businessId, environment, startOfLocalDayMs(nowMs, tz));
      if (spent >= policy.dailyBudgetMinor) out.push({ subject: environment, severity: 'critical', title: `Daily budget used up (${environment})`, summary: `Spending reached the daily budget of ${(policy.dailyBudgetMinor / 100).toFixed(2)} BDT. New calls wait until tomorrow or until you raise the budget.`, data: { environment, spentMinor: spent, budgetMinor: policy.dailyBudgetMinor } });
      else if (spent >= params.warnShare * policy.dailyBudgetMinor) out.push({ subject: environment, severity: 'warning', title: `Daily budget almost used (${environment})`, summary: `Spending is ${Math.round((spent / policy.dailyBudgetMinor) * 100)} percent of the daily budget of ${(policy.dailyBudgetMinor / 100).toFixed(2)} BDT.`, data: { environment, spentMinor: spent, budgetMinor: policy.dailyBudgetMinor } });
    }
    return out;
  },

  webhook_failures({ db, nowMs, nowIso, businessId, params }) {
    const since = new Date(nowMs - params.windowMinutes * MIN).toISOString();
    const dead = db.table('webhook_deliveries').count((d) => d.business_id === businessId && d.status === 'dead' && d.updated_at >= since && !d.is_test);
    const open = db.table('webhook_endpoints').find((e) => e.business_id === businessId && e.circuit_open_until && e.circuit_open_until > nowIso);
    const out = [];
    if (dead >= params.failedDeliveries) out.push({ subject: 'deliveries', severity: 'warning', title: 'Deliveries to your website are failing', summary: `${dead} webhook deliveries gave up in the past ${params.windowMinutes} minutes. Your website may be down or rejecting our requests. Open the dead letters to replay them.`, data: { dead } });
    for (const e of open) out.push({ subject: e.id, severity: 'warning', title: 'A webhook endpoint is paused after repeated failures', summary: `Deliveries to ${new URL(e.url).host} are paused until ${e.circuit_open_until} because it kept failing.`, data: { endpointId: e.id } });
    return out;
  },

  call_volume_limit({ db, nowMs, businessId, params }) {
    const since = new Date(nowMs - 60 * MIN).toISOString();
    const out = [];
    for (const environment of ['live', 'test']) {
      const n = db.table('call_attempts').count((a) => a.business_id === businessId && a.started_at && a.started_at >= since && db.table('calls').get(a.call_id)?.environment === environment);
      if (n >= params.maxAttemptsPerHour) out.push({ subject: environment, severity: 'warning', title: `Call volume is over the hourly limit (${environment})`, summary: `${n} call attempts started in the past hour. Your limit is ${params.maxAttemptsPerHour}.`, data: { environment, attempts: n } });
    }
    return out;
  },

  unauthorized_api_activity({ db, nowMs, businessId, params }) {
    const since = new Date(nowMs - params.windowMinutes * MIN - 3_600_000).toISOString();
    const rows = db.table('api_usage_hourly').find((r) => r.business_id === businessId && r.hour_start >= since);
    const rejected = rows.reduce((s, r) => s + (r.rejected ?? 0) + (r.rate_limited ?? 0), 0);
    return rejected >= params.rejectedRequests ? [{ subject: 'api', severity: 'critical', title: 'Many integration requests were rejected', summary: `${rejected} requests from your integration keys were rejected or rate limited recently. A key may be leaking, a script may be misconfigured, or someone is probing the API. Review the API keys.`, data: { rejected } }] : [];
  },

  callbacks_overdue({ services, nowMs, businessId, params }) {
    const limit = new Date(nowMs - params.overdueMinutes * MIN).toISOString();
    const late = services.calls.listCallbacks(businessId, { status: 'open' }).filter((c) => c.dueAt < limit);
    return late.length ? [{ subject: 'callbacks', severity: 'warning', title: 'Customers are waiting for a callback', summary: `${late.length} callback requests are more than ${params.overdueMinutes} minutes overdue.`, data: { count: late.length } }] : [];
  },
};

export { DAY_MS };
