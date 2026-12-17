import { startOfLocalDayMs, localParts } from '../../common/time-zone.mjs';

const DAY_MS = 86_400_000;
const DECISIVE = ['confirmed', 'cancellation_requested', 'agent_transferred', 'agent_callback'];

/**
 * Operational analytics beyond the call report (plan 13.1 and 13.2): when calls work best, which campaign and which attempt number converts,
 * how long a workflow takes to finish, and how the team handles transfers. Product, category and segment cuts come with the workflow builder (Phase 5).
 */
export function createOperationsReport(core) {
  const { db, clock, services } = core;
  const share = (n, d) => (d ? Math.round((n / d) * 1000) / 1000 : null);
  const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };

  return {
    report({ businessId, environment, days = 14 }) {
      const tz = services.businesses.get(businessId).timezone;
      const fromMs = startOfLocalDayMs(clock.nowMs(), tz) - (days - 1) * DAY_MS;
      const fromIso = new Date(fromMs).toISOString();
      const calls = db.table('calls').find((c) => c.business_id === businessId && c.environment === environment && c.purpose === 'order_confirmation' && c.created_at >= fromIso);
      const callById = new Map(calls.map((c) => [c.id, c]));
      const attempts = db.table('call_attempts').find((a) => a.business_id === businessId && callById.has(a.call_id) && a.submit_state !== 'rejected' && a.ended_at);

      const bucket = (n) => Array.from({ length: n }, (_, i) => ({ key: i, attempts: 0, answered: 0, confirmed: 0 }));
      const hours = bucket(24); const weekdays = bucket(7);
      for (const a of attempts) {
        const p = localParts(Date.parse(a.started_at ?? a.created_at), tz);
        for (const b of [hours[Math.floor(p.minutesOfDay / 60)], weekdays[p.weekday]]) { b.attempts += 1; if (a.provider_outcome === 'answered') b.answered += 1; if (a.customer_response === 'confirm') b.confirmed += 1; }
      }
      const rates = (b) => ({ ...b, answerRate: share(b.answered, b.attempts), confirmationRate: share(b.confirmed, b.answered) });

      const byAttemptNo = new Map();
      for (const a of attempts) { const r = byAttemptNo.get(a.attempt_no) ?? { attemptNo: a.attempt_no, attempts: 0, answered: 0, confirmed: 0 }; r.attempts += 1; if (a.provider_outcome === 'answered') r.answered += 1; if (a.customer_response === 'confirm') r.confirmed += 1; byAttemptNo.set(a.attempt_no, r); }

      const finished = calls.filter((c) => c.final_outcome && c.completed_at);
      const minutes = finished.filter((c) => DECISIVE.includes(c.final_outcome)).map((c) => Math.max(Math.round((Date.parse(c.completed_at) - Date.parse(c.created_at)) / 60_000), 0));
      const byCampaign = new Map();
      for (const c of calls) {
        const r = byCampaign.get(c.campaign_id) ?? { campaignId: c.campaign_id, name: services.campaigns.get(businessId, c.campaign_id)?.name ?? 'Removed campaign', calls: 0, finished: 0, confirmed: 0, cancellationRequested: 0, agentTransferred: 0, unreached: 0 };
        r.calls += 1; if (c.final_outcome) r.finished += 1;
        if (c.final_outcome === 'confirmed') r.confirmed += 1; if (c.final_outcome === 'cancellation_requested') r.cancellationRequested += 1;
        if (['agent_transferred', 'agent_callback'].includes(c.final_outcome)) r.agentTransferred += 1; if (['unreached', 'no_response'].includes(c.final_outcome)) r.unreached += 1;
        byCampaign.set(c.campaign_id, r);
      }
      const orderedAttempts = finished.length ? Math.round((finished.reduce((s, c) => s + c.attempt_count, 0) / finished.length) * 100) / 100 : null;

      return {
        environment, days, from: fromIso,
        byHour: hours.map(rates).map(({ key, ...r }) => ({ hour: key, ...r })),
        byWeekday: weekdays.map(rates).map(({ key, ...r }) => ({ weekday: key, ...r })),
        byAttemptNo: [...byAttemptNo.values()].sort((a, b) => a.attemptNo - b.attemptNo).map((r) => ({ ...r, answerRate: share(r.answered, r.attempts), confirmationRate: share(r.confirmed, r.answered) })),
        byCampaign: [...byCampaign.values()].map((r) => ({ ...r, confirmationRate: share(r.confirmed, r.finished) })),
        workflow: { finished: finished.length, decided: minutes.length, averageAttemptsPerOrder: orderedAttempts, medianMinutesToDecision: median(minutes), averageMinutesToDecision: minutes.length ? Math.round(minutes.reduce((s, m) => s + m, 0) / minutes.length) : null },
        transfers: services.agents.stats(businessId, fromMs),
      };
    },
  };
}
