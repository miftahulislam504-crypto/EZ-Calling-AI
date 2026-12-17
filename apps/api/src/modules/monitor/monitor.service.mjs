import { AppError, MONITOR } from '../../common/platform.mjs';
import { startOfLocalDayMs } from '../../common/time-zone.mjs';

const DAY_MS = 86_400_000;

/**
 * The live monitor and the failure queue (plan sections 12.3 and 16.3). It reads from the calls, agents, providers and alerts services and writes nothing
 * of its own: every control calls the service that owns the thing being changed, so rules and audit entries stay in one place.
 * Phone numbers are masked, and recordings and transcripts are never part of a snapshot.
 */
export function createMonitorService(core) {
  const { db, clock, services } = core;
  const nowMs = () => clock.nowMs();

  const providerHealth = (a) => (a.status !== 'active' ? 'paused' : a.circuitOpenUntil ? 'circuit_open' : a.consecutiveFailures > 0 ? 'degraded' : 'healthy');

  const service = {
    /** Everything the live monitor page shows, for one environment. */
    async snapshot(businessId, environment) {
      const tz = services.businesses.get(businessId).timezone;
      const view = services.calls.liveView(businessId, environment);
      const roster = services.agents.list(businessId);
      const policy = services.contactPolicy.effective(businessId);
      const stop = services.contactPolicy.emergencyStop();
      const campaigns = (await services.campaigns.list(businessId)).filter((c) => c.environment === environment);
      const providers = services.providers.list(businessId).filter((a) => a.environment === environment).map((a) => ({
        id: a.id, label: a.label, provider: a.provider, status: a.status, health: providerHealth(a), circuitOpenUntil: a.circuitOpenUntil, consecutiveFailures: a.consecutiveFailures, lastError: a.lastError, lastSuccessAt: a.lastSuccessAt,
        inUse: view.active.filter((c) => c.providerAccountId === a.id).length, concurrencyLimit: a.concurrencyLimit, rateLimitPerMinute: a.rateLimitPerMinute,
      }));
      const failures = await service.failures(businessId);
      const spent = services.usage.spentSince(businessId, environment, startOfLocalDayMs(nowMs(), tz));
      const active = view.active.map((c) => {
        const onLine = roster.items.find((a) => a.currentCallId === c.id && ['RINGING', 'BUSY'].includes(a.state));
        return { ...c, long: c.talkSeconds >= MONITOR.longCallSeconds, agent: onLine ? { id: onLine.id, name: onLine.name, state: onLine.state } : null };
      });
      return {
        generatedAt: clock.now().toISOString(), environment,
        controls: {
          emergencyStop: stop, paused: policy.paused, pausedReason: policy.pausedReason ?? null,
          campaigns: campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status })), providers: providers.map((p) => ({ id: p.id, label: p.label, status: p.status })),
        },
        active, queue: view.queue, providers,
        agents: { counts: roster.counts, items: roster.items.map((a) => ({ id: a.id, name: a.name, state: a.state, stateSince: a.stateSince, currentCallId: a.currentCallId, eligibleNow: a.eligibleNow, onSchedule: a.onSchedule })) },
        limits: { maxConcurrentCalls: policy.maxConcurrentCalls, activeCalls: view.active.filter((c) => ['SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'TRANSFER_PENDING'].includes(c.status)).length },
        spend: { spentTodayMinor: spent, dailyBudgetMinor: policy.dailyBudgetMinor, currency: 'BDT', usedShare: policy.dailyBudgetMinor ? Math.min(spent / policy.dailyBudgetMinor, 1) : null },
        attention: { ...failures.counts, openIncidents: services.alerts.openCount(businessId) },
      };
    },

    /** The failure queue: one list of everything that needs a person, each with the actions that make sense for it. */
    async failures(businessId) {
      const view = services.calls.failureView(businessId, { sinceMs: nowMs() - DAY_MS });
      const items = [];
      for (const c of view.review) items.push({ id: `call_review:${c.id}`, kind: 'call_review', callId: c.id, externalOrderId: c.externalOrderId, phone: c.phone, reason: c.reviewReason, status: c.status, since: c.updatedAt, severity: 'warning', actions: ['replay', 'resolve'] });
      for (const c of view.held) items.push({ id: `held_call:${c.id}`, kind: 'held_call', callId: c.id, externalOrderId: c.externalOrderId, phone: c.phone, reason: c.holdReason, status: c.status, since: c.updatedAt, severity: 'warning', actions: ['start_now', 'cancel'] });
      for (const c of view.blocked) items.push({ id: `blocked_call:${c.id}`, kind: 'blocked_call', callId: c.id, externalOrderId: c.externalOrderId, phone: c.phone, reason: c.holdReason, status: c.status, since: c.updatedAt, severity: 'info', actions: [] });
      const nowIso = clock.now().toISOString();
      for (const cb of services.calls.listCallbacks(businessId, { status: 'open' }).filter((x) => x.dueAt < nowIso)) items.push({ id: `callback_overdue:${cb.id}`, kind: 'callback_overdue', callId: cb.callId, callbackId: cb.id, externalOrderId: cb.externalOrderId, reason: cb.reason, since: cb.dueAt, severity: 'warning', actions: [] });
      const dead = services.deadLetters.list(businessId, { status: 'open', limit: 100 }).items.filter((d) => d.source !== 'call');
      for (const d of dead) items.push({ id: `dead_letter:${d.id}`, kind: 'dead_letter', deadLetterId: d.id, source: d.source, reason: d.reason, since: d.createdAt, severity: 'warning', actions: ['replay', 'dismiss'] });
      items.sort((a, b) => b.since.localeCompare(a.since));
      const count = (k) => items.filter((i) => i.kind === k).length;
      return { items, counts: { needsReview: count('call_review'), held: count('held_call'), blockedToday: count('blocked_call'), callbacksOverdue: count('callback_overdue'), deadLetters: count('dead_letter'), total: items.filter((i) => i.severity !== 'info').length } };
    },

    /** Replay one flagged call. A new call is started for the order and the flag on the old one is cleared. */
    async replayCall({ businessId, callId, actorUser }) {
      const letter = services.deadLetters.list(businessId, { status: 'open', source: 'call', limit: 100 }).items.find((d) => d.referenceId === callId);
      const replayed = letter ? (await services.deadLetters.replay({ businessId, id: letter.id, actorUser })).result : await services.calls.replayFromDeadLetter({ businessId, callId, actorUser });
      if (replayed?.status === 'started') { try { await services.calls.resolveReview({ businessId, callId, actorUser, note: 'replayed' }); } catch (error) { if (!(error instanceof AppError)) throw error; } }
      return replayed;
    },
    /** Replay every flagged call. Each one is tried on its own, so one that cannot be replayed does not stop the rest. */
    async replayAll({ businessId, actorUser }) {
      const { items } = await service.failures(businessId);
      const result = { started: 0, failed: 0 };
      for (const i of items.filter((x) => x.kind === 'call_review')) { const r = await service.replayCall({ businessId, callId: i.callId, actorUser }); if (r?.status === 'started') result.started += 1; else result.failed += 1; }
      return result;
    },

    /**
     * The extra Overview numbers of plan 12.2: what was received, answered and spent today, how often the workflow reached a customer decision, and how the
     * providers and the team look. Read straight from the tables, counts only.
     */
    overviewExtras(businessId, environment) {
      const tz = services.businesses.get(businessId).timezone;
      const dayStart = new Date(startOfLocalDayMs(nowMs(), tz)).toISOString();
      const weekStart = new Date(startOfLocalDayMs(nowMs(), tz) - 6 * DAY_MS).toISOString();
      const attempts = db.table('call_attempts').find((a) => a.business_id === businessId && a.created_at >= dayStart);
      const mineToday = attempts.filter((a) => db.table('calls').get(a.call_id)?.environment === environment);
      const finished = db.table('calls').find((c) => c.business_id === businessId && c.environment === environment && c.purpose === 'order_confirmation' && ['COMPLETED', 'TRANSFERRED', 'FAILED', 'CANCELLED'].includes(c.status) && c.updated_at >= weekStart);
      const decided = finished.filter((c) => ['confirmed', 'cancellation_requested', 'agent_transferred', 'agent_callback'].includes(c.final_outcome)).length;
      const roster = services.agents.counts(businessId);
      const providers = services.providers.list(businessId).filter((a) => a.environment === environment);
      return {
        environment,
        receivedToday: { events: db.table('external_events').count((e) => e.business_id === businessId && e.environment === environment && e.received_at >= dayStart), orders: db.table('orders').count((o) => o.business_id === businessId && o.environment === environment && o.created_at >= dayStart) },
        answeredToday: mineToday.filter((a) => a.provider_outcome === 'answered' || a.answered_at).length,
        minutesToday: Math.round((mineToday.reduce((s, a) => s + (a.duration_seconds ?? 0), 0) / 60) * 10) / 10,
        estimatedCostTodayMinor: mineToday.reduce((s, a) => s + (a.cost_minor ?? 0), 0),
        workflowSuccess: { finished: finished.length, decided, rate: finished.length ? Math.round((decided / finished.length) * 1000) / 1000 : null, windowDays: 7 },
        providerHealth: { total: providers.length, healthy: providers.filter((a) => providerHealth(a) === 'healthy').length, items: providers.map((a) => ({ id: a.id, label: a.label, health: providerHealth(a) })) },
        agents: roster, openIncidents: services.alerts.openCount(businessId),
      };
    },

    // ---- controls (monitor.control): each one calls the owning service
    pauseWorkspace: (args) => services.contactPolicy.setPaused(args),
    setCampaignPaused: ({ businessId, campaignId, paused, actorUser }) => services.campaigns.setStatus({ businessId, actorUser, id: campaignId, status: paused ? 'paused' : 'active' }),
    setProviderPaused: ({ businessId, accountId, paused, actorUser }) => services.providers.update({ businessId, actorUser, id: accountId, patch: { status: paused ? 'paused' : 'active' } }),
    drain: (args) => services.calls.drainWaiting(args),
  };
  return service;
}
