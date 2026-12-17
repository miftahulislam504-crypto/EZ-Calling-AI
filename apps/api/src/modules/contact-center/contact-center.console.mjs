import { AppError, agentFeaturesOf } from '../../common/platform.mjs';

const mask = (phone) => (phone ? `${String(phone).slice(0, 5)}••••${String(phone).slice(-2)}` : null);

/**
 * What the agent and the supervisor see: the screen-pop with customer context (plan 4.8: customer context screen-pop), the supervisor's live wall,
 * the callback queue, and the softphone session. The screen-pop never shows a phone number; fields are chosen by the workspace.
 */
export function createConsole(core, { settings, skills, dispositions, queue }) {
  const { db, clock, services } = core;
  const callsTable = db.table('calls');
  const tickets = db.table('support_tickets');
  const ai = db.table('ai_conversations');
  const noteRows = db.table('agent_notes');
  const dispRows = db.table('call_dispositions');
  const transfers = db.table('agent_transfers');
  const now = () => clock.now().toISOString();

  const c = {
    /** The customer context for one call. `agentId` limits it to calls offered to that agent; a supervisor passes null. */
    screenPop({ businessId, callId, agentId }) {
      const call = services.calls.get(businessId, callId);
      if (!call) throw new AppError('NOT_FOUND', 'Call not found');
      if (agentId && !dispositions.offeredCall(businessId, callId, agentId)) throw new AppError('NOT_FOUND', 'Call not found');
      const cfg = settings.get(businessId);
      const fields = new Set(cfg.screenPopFields);
      const customer = call.customer_id ? services.customers.get(businessId, call.customer_id) : null;
      const out = { callId, status: call.status, outcome: call.final_outcome, fields: [...fields], requiredSkills: skills.requiredFor(call) };
      const others = call.customer_id ? callsTable.find((x) => x.business_id === businessId && x.customer_id === call.customer_id && x.id !== callId && x.purpose !== 'test_call').sort((a, b) => b.created_at.localeCompare(a.created_at)) : [];
      if (fields.has('customer')) out.customer = { firstName: String(customer?.name ?? '').split(/\s+/)[0] || null, language: customer?.language ?? null, previousCalls: others.length, lastContactedAt: customer?.last_contacted_at ?? null };
      if (fields.has('order')) out.order = services.agents.contextFor(businessId, call);
      if (fields.has('history')) {
        out.history = others.slice(0, 5).map((x) => ({ callId: x.id, at: x.created_at, outcome: x.final_outcome ?? x.status, disposition: dispRows.findOne((r) => r.call_id === x.id)?.code ?? null }));
        out.recentNotes = call.customer_id ? noteRows.find((n) => n.business_id === businessId && n.customer_id === call.customer_id && n.call_id !== callId).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 3).map(dispositions.publicNote) : [];
      }
      if (fields.has('tickets')) out.tickets = call.customer_id ? tickets.find((t) => t.business_id === businessId && t.customer_id === call.customer_id && !['resolved', 'closed'].includes(t.status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5).map((t) => ({ id: t.id, title: t.title, priority: t.priority, status: t.status, createdAt: t.created_at })) : [];
      if (fields.has('ai_summary')) { const conv = ai.find((x) => x.business_id === businessId && x.call_id === callId && x.summary)[0]; out.aiSummary = conv ? { summary: conv.summary, result: conv.result, handoffReason: conv.handoff_reason } : null; }
      out.notes = dispositions.listNotes(businessId, callId);
      out.disposition = dispositions.forCall(businessId, callId);
      return out;
    },

    /** The supervisor's live view of the contact center: who is doing what, who waits, what is overdue, and today's numbers. */
    wall(businessId) {
      const roster = services.agents.list(businessId);
      const timezoneStart = new Date(clock.nowMs() - 24 * 3600_000).getTime();
      const callbacks = c.callbacks(businessId);
      const waiting = queue.waiting(businessId);
      return {
        at: now(),
        counts: { ...roster.counts, waiting: waiting.length, callbacksOpen: callbacks.items.length, callbacksOverdue: callbacks.items.filter((x) => x.overdue).length },
        agents: roster.items.filter((a) => a.status === 'active').map((a) => ({ id: a.id, name: a.name, state: a.state, stateSince: a.stateSince, onSchedule: a.onSchedule, acceptsTransfers: a.acceptsTransfers, today: a.today, skills: [...skills.ofAgent(a.id).entries()].map(([key, level]) => ({ key, level })), missingDispositions: dispositions.missingFor(businessId, a.id, { sinceMs: timezoneStart }).length })),
        waiting,
        queueToday: queue.stats(businessId, timezoneStart),
        dispositionsToday: dispositions.summary(businessId, timezoneStart),
      };
    },

    /** Open callback requests oldest first, with the number hidden. Agents get the number only through their own audited callback list. */
    callbacks(businessId) {
      const items = services.calls.listCallbacks(businessId, { status: 'open' }).map((cb) => {
        const call = services.calls.get(businessId, cb.callId);
        return { id: cb.id, callId: cb.callId, reason: cb.reason, dueAt: cb.dueAt, createdAt: cb.createdAt, overdue: cb.dueAt < now(), waitingMinutes: Math.max(Math.round((clock.nowMs() - Date.parse(cb.createdAt)) / 60_000), 0), phone: mask(call?.phone), externalOrderId: call?.snapshot?.order?.externalId ?? null, note: cb.note ?? null };
      }).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
      return { items };
    },

    /** Whether the agent's browser could place and take calls, and a session when it can. The platform only issues a session; the provider carries the audio. */
    async softphone({ businessId, userId, actorUser, environment = 'test', create = false }) {
      const cfg = settings.get(businessId);
      const agent = services.agents.forUser(businessId, userId);
      const unavailable = (reason) => ({ available: false, reason });
      if (!agent) return unavailable('No agent profile is linked to your account.');
      if (!cfg.softphoneEnabled) return unavailable('The softphone is switched off for this workspace.');
      const picked = services.providers.select({ businessId, environment, requires: ['supportsTransfer'], usage: () => ({ active: 0, startedLastMinute: 0 }) });
      if (!picked.ok) return unavailable('There is no provider account that can carry a browser session in this environment.');
      const features = agentFeaturesOf(picked.adapter);
      if (!features.softphone) return unavailable('The provider on this account does not offer browser calling. Agents take calls on their phone.');
      if (!create) return { available: true, provider: picked.account.label, mode: 'ready' };
      const session = await picked.adapter.createSoftphoneSession({ agentRef: agent.id });
      await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'softphone.session_created', targetType: 'agent', targetId: agent.id, metadata: { provider: picked.account.provider, mode: session.mode } });
      return { available: true, provider: picked.account.label, mode: session.mode, session: { id: session.sessionId, expiresAt: session.expiresAt, media: session.media === true } };
    },
  };
  void transfers;
  return c;
}
