import { AppError, DEFAULT_AGENT_SCHEDULE, DEFAULT_ROUTING_POLICY, ROUTING_STRATEGIES, maskPhone, newId, normalizePhone, roleHasPermission } from '../../common/platform.mjs';
import { paginateNewest } from '../../common/pagination.mjs';
import { isHm, startOfLocalDayMs } from '../../common/time-zone.mjs';
import { createAgentPresence } from './agents.presence.mjs';
import { createAgentRouting, onSchedule } from './agents.routing.mjs';

/**
 * Agents: the customer care team (plan section 4.8, Phase 4 scope). The directory holds each agent's profile, phone number and working schedule; presence says
 * who can take a transfer now; the routing policy says how a transfer picks an agent. Agents can link to a workspace member so they can set their own
 * availability and see the calls transferred to them, with the order context they need and no more.
 */
export function createAgentsService(core) {
  const { db, clock, config, services, metrics } = core;
  const agents = db.table('agents');
  const policies = db.table('routing_policies');
  const now = () => clock.now().toISOString();
  const nowMs = () => clock.nowMs();
  const D = DEFAULT_ROUTING_POLICY;
  const swept = metrics.counter('agent_presence_sweeps_total', 'Agent states changed by the sweep', ['action']);

  const presence = createAgentPresence(core);

  // ---- routing policy
  const policyFromRow = (r) => ({ strategy: r.strategy, ringTimeoutSeconds: r.ring_timeout_seconds, maxAgentsPerCall: r.max_agents_per_call, wrapUpSeconds: r.wrap_up_seconds, fallbackNumber: r.fallback_number, useCampaignNumber: r.use_campaign_number, callbackDelayMinutes: r.callback_delay_minutes });
  const policyOf = (businessId) => { const row = policies.findOne((p) => p.business_id === businessId); return row ? policyFromRow(row) : { ...D }; };
  const agentRows = (businessId) => agents.find((a) => a.business_id === businessId);
  const routing = createAgentRouting(core, { presence, policyOf, agentRows });

  // ---- validation
  const cleanSchedule = (input) => {
    const base = { ...DEFAULT_AGENT_SCHEDULE, days: [...DEFAULT_AGENT_SCHEDULE.days] };
    const s = { ...base, ...(input ?? {}) };
    const errors = [];
    if (typeof s.enabled !== 'boolean') errors.push({ path: 'schedule.enabled', message: 'must be true or false' });
    if (!Array.isArray(s.days) || s.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) errors.push({ path: 'schedule.days', message: 'must list days from 0 (Sunday) to 6 (Saturday)' });
    if (!isHm(s.start)) errors.push({ path: 'schedule.start', message: 'must be a time such as 09:00' });
    if (!isHm(s.end)) errors.push({ path: 'schedule.end', message: 'must be a time such as 18:00' });
    if (s.enabled && Array.isArray(s.days) && s.days.length === 0) errors.push({ path: 'schedule.days', message: 'must include at least one day' });
    if (s.enabled && s.start === s.end) errors.push({ path: 'schedule.end', message: 'must differ from the start of the shift' });
    if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
    return { enabled: s.enabled, days: [...new Set(s.days)].sort(), start: s.start, end: s.end };
  };
  const cleanPhone = (raw, path = 'phone') => { const n = normalizePhone(raw); if (!n.valid) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path, message: 'must be a valid phone number' }] }); return n.e164; };
  const conflictMessage = (error) => {
    const fields = error?.details?.fields ?? [];
    return fields.includes('phone') ? 'Another agent already uses this phone number' : fields.includes('user_id') ? 'This team member already has an agent profile' : 'This agent already exists';
  };
  const checkMember = (businessId, userId) => {
    if (!userId) return null;
    const member = services.members.getActive(userId, businessId);
    if (!member) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'userId', message: 'choose a member of this workspace' }] });
    return member;
  };

  const todayStats = (businessId, agentId, dayStartMs) => {
    const rows = routing.transfers.find((t) => t.business_id === businessId && t.agent_id === agentId && Date.parse(t.offered_at) >= dayStartMs);
    return { offered: rows.length, connected: rows.filter((t) => ['connected', 'completed'].includes(t.status)).length, missed: rows.filter((t) => ['no_answer', 'busy', 'failed'].includes(t.status)).length };
  };

  const service = {
    presence, routing,
    policy: policyOf,
    policyPublic: (businessId) => ({ ...policyOf(businessId), defaults: { ...D } }),
    getRow: (businessId, id) => { const row = agents.get(id); return row && row.business_id === businessId ? row : null; },
    forUser: (businessId, userId) => agents.findOne((a) => a.business_id === businessId && a.user_id === userId && a.status === 'active'),

    toPublic(agent, timeZone) {
      const p = presence.forAgent(agent.id);
      const state = p?.state ?? 'OFFLINE';
      const on = onSchedule(agent.schedule, timeZone, nowMs());
      const user = agent.user_id ? services.users.get(agent.user_id) : null;
      return {
        id: agent.id, name: agent.name, phone: agent.phone, status: agent.status, acceptsTransfers: agent.accepts_transfers, schedule: agent.schedule, onSchedule: on,
        userId: agent.user_id, linkedUser: user ? { name: user.name, email: user.email } : null,
        state, stateSince: p?.state_since ?? agent.created_at, wrapUpUntil: p?.wrap_up_until ?? null, currentCallId: p?.current_call_id ?? null, lastOfferedAt: p?.last_offered_at ?? null, lastConnectedAt: p?.last_connected_at ?? null,
        eligibleNow: agent.status === 'active' && agent.accepts_transfers && state === 'AVAILABLE' && on,
        today: todayStats(agent.business_id, agent.id, startOfLocalDayMs(nowMs(), timeZone)), createdAt: agent.created_at, archivedAt: agent.archived_at,
      };
    },

    list(businessId, { includeArchived = false } = {}) {
      const tz = services.businesses.get(businessId).timezone;
      const rows = agentRows(businessId).filter((a) => includeArchived || a.status === 'active').sort((a, b) => a.name.localeCompare(b.name));
      const items = rows.map((a) => service.toPublic(a, tz));
      const count = (s) => items.filter((a) => a.status === 'active' && a.state === s).length;
      return { items, policy: service.policyPublic(businessId), counts: { total: items.filter((a) => a.status === 'active').length, available: count('AVAILABLE'), ringing: count('RINGING'), busy: count('BUSY'), wrapUp: count('WRAP_UP'), offline: count('OFFLINE'), eligibleNow: items.filter((a) => a.eligibleNow).length } };
    },

    async create({ businessId, actorUser, name, phone, userId = null, acceptsTransfers = true, schedule }) {
      const e164 = cleanPhone(phone); const clean = cleanSchedule(schedule);
      return db.transaction(async () => {
        checkMember(businessId, userId);
        const stamp = now();
        let row;
        try { row = agents.insert({ id: newId(), business_id: businessId, user_id: userId, name: name.trim(), phone: e164, status: 'active', accepts_transfers: acceptsTransfers, schedule: clean, created_by: actorUser.id, created_at: stamp, updated_at: stamp, archived_at: null }); } catch (error) {
          if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', conflictMessage(error)); throw error;
        }
        presence.ensure(row);
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent.created', targetType: 'agent', targetId: row.id, metadata: { linked: Boolean(userId) } });
        return service.toPublic(row, services.businesses.get(businessId).timezone);
      });
    },

    async update({ businessId, actorUser, id, patch }) {
      const next = {};
      if (patch.name !== undefined) next.name = patch.name.trim();
      if (patch.phone !== undefined) next.phone = cleanPhone(patch.phone);
      if (patch.acceptsTransfers !== undefined) next.accepts_transfers = patch.acceptsTransfers;
      if (patch.schedule !== undefined) next.schedule = cleanSchedule(patch.schedule);
      if (patch.userId !== undefined) next.user_id = patch.userId || null;
      return db.transaction(async () => {
        const row = service.getRow(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Agent not found');
        if (next.user_id) checkMember(businessId, next.user_id);
        let updated;
        try { updated = agents.update(id, { ...next, updated_at: now() }); } catch (error) { if (error instanceof AppError && error.code === 'CONFLICT') throw new AppError('CONFLICT', conflictMessage(error)); throw error; }
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent.updated', targetType: 'agent', targetId: id, metadata: { fields: Object.keys(patch) } });
        return service.toPublic(updated, services.businesses.get(businessId).timezone);
      });
    },

    /** Archive an agent: no more transfers, history kept. Not while the agent is on a call. */
    async archive({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = service.getRow(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Agent not found');
        if (row.status === 'archived') throw new AppError('CONFLICT', 'This agent is already archived');
        const p = presence.ensure(row);
        if (['RINGING', 'BUSY'].includes(p.state)) throw new AppError('CONFLICT', 'This agent is on a call. Archive once the call ends');
        if (['AVAILABLE', 'WRAP_UP'].includes(p.state)) presence.move(row, 'go_offline', { source: 'supervisor', actorUserId: actorUser.id, detail: { reason: 'archived' } });
        const updated = agents.update(id, { status: 'archived', archived_at: now(), updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent.archived', targetType: 'agent', targetId: id, metadata: {} });
        return service.toPublic(updated, services.businesses.get(businessId).timezone);
      });
    },

    async restore({ businessId, actorUser, id }) {
      return db.transaction(async () => {
        const row = service.getRow(businessId, id);
        if (!row) throw new AppError('NOT_FOUND', 'Agent not found');
        if (row.status !== 'archived') throw new AppError('CONFLICT', 'This agent is not archived');
        const updated = agents.update(id, { status: 'active', archived_at: null, updated_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent.restored', targetType: 'agent', targetId: id, metadata: {} });
        return service.toPublic(updated, services.businesses.get(businessId).timezone);
      });
    },

    // ---- presence controls

    /** Set availability. `source` is 'agent' for a person changing their own state and 'supervisor' for someone else. */
    async setAvailability({ businessId, agentId, available, source, actorUser }) {
      return db.transaction(async () => {
        const agent = service.getRow(businessId, agentId);
        if (!agent) throw new AppError('NOT_FOUND', 'Agent not found');
        if (agent.status !== 'active') throw new AppError('CONFLICT', 'This agent is archived');
        const p = presence.ensure(agent);
        if (['RINGING', 'BUSY'].includes(p.state)) throw new AppError('CONFLICT', available ? 'A call is in progress' : 'Finish the current call first');
        if (available && p.state === 'WRAP_UP' && source === 'agent' && services.contactCenter?.dispositionPending(p)) throw new AppError('CONFLICT', 'Record how the last call ended before taking the next one');
        const trigger = available ? (p.state === 'WRAP_UP' ? 'wrap_up_done' : p.state === 'OFFLINE' ? 'go_online' : null) : (p.state === 'OFFLINE' ? null : 'go_offline');
        if (trigger) {
          presence.move(agent, trigger, { source, actorUserId: actorUser.id });
          await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent.availability_changed', targetType: 'agent', targetId: agentId, metadata: { available, source } });
        }
        return service.toPublic(agents.get(agentId), services.businesses.get(businessId).timezone);
      });
    },

    /** Supervisor reset of an agent stuck ringing, busy or in wrap-up. */
    async resetAgent({ businessId, agentId, actorUser }) {
      return db.transaction(async () => {
        const agent = service.getRow(businessId, agentId);
        if (!agent) throw new AppError('NOT_FOUND', 'Agent not found');
        const p = presence.ensure(agent);
        if (!['RINGING', 'BUSY', 'WRAP_UP'].includes(p.state)) throw new AppError('CONFLICT', 'Only an agent who is ringing, busy or in wrap-up can be reset');
        routing.closeOpenFor(agentId, 'reset_by_supervisor');
        presence.move(agent, 'reset', { source: 'supervisor', actorUserId: actorUser.id, detail: { from: p.state } });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'agent.reset', targetType: 'agent', targetId: agentId, metadata: { from: p.state } });
        return service.toPublic(agents.get(agentId), services.businesses.get(businessId).timezone);
      });
    },

    history: (businessId, agentId, limit = 50) => (service.getRow(businessId, agentId) ? presence.recent(agentId, limit).map((e) => ({ id: e.id, from: e.from_state, to: e.to_state, trigger: e.trigger, source: e.source, applied: e.applied, callId: e.call_id, occurredAt: e.occurred_at })) : null),

    // ---- routing policy

    async updatePolicy({ businessId, actorUser, patch }) {
      const errors = [];
      const next = { ...policyOf(businessId) };
      if (patch.strategy !== undefined) { if (ROUTING_STRATEGIES.includes(patch.strategy)) next.strategy = patch.strategy; else errors.push({ path: 'strategy', message: `must be one of ${ROUTING_STRATEGIES.join(', ')}` }); }
      for (const [key, min, max] of [['ringTimeoutSeconds', 10, 60], ['maxAgentsPerCall', 1, 10], ['wrapUpSeconds', 0, 600], ['callbackDelayMinutes', 5, 1440]]) {
        if (patch[key] !== undefined) { if (Number.isInteger(patch[key]) && patch[key] >= min && patch[key] <= max) next[key] = patch[key]; else errors.push({ path: key, message: `must be a whole number from ${min} to ${max}` }); }
      }
      if (patch.useCampaignNumber !== undefined) next.useCampaignNumber = Boolean(patch.useCampaignNumber);
      if (patch.fallbackNumber !== undefined) { if (patch.fallbackNumber === '' || patch.fallbackNumber === null) next.fallbackNumber = null; else { const n = normalizePhone(patch.fallbackNumber); if (n.valid) next.fallbackNumber = n.e164; else errors.push({ path: 'fallbackNumber', message: 'must be a valid phone number' }); } }
      if (errors.length) throw new AppError('VALIDATION_FAILED', undefined, { details: errors });
      return db.transaction(async () => {
        const row = policies.findOne((p) => p.business_id === businessId);
        const cols = { strategy: next.strategy, ring_timeout_seconds: next.ringTimeoutSeconds, max_agents_per_call: next.maxAgentsPerCall, wrap_up_seconds: next.wrapUpSeconds, fallback_number: next.fallbackNumber, use_campaign_number: next.useCampaignNumber, callback_delay_minutes: next.callbackDelayMinutes, updated_by: actorUser.id, updated_at: now() };
        if (row) policies.update(row.id, cols); else policies.insert({ id: newId(), business_id: businessId, ...cols, created_at: now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'routing_policy.updated', targetType: 'routing_policy', targetId: businessId, metadata: { fields: Object.keys(patch) } });
        return service.policyPublic(businessId);
      });
    },

    // ---- transfer log and the agent's own view

    toPublicTransfer(t) {
      const agent = t.agent_id ? agents.get(t.agent_id) : null;
      const call = services.calls.get(t.business_id, t.call_id);
      return {
        id: t.id, environment: t.environment, callId: t.call_id, externalOrderId: call?.snapshot?.order?.externalId ?? null, position: t.position, targetKind: t.target_kind, agentId: t.agent_id, agentName: agent?.name ?? null,
        targetPhone: t.target_kind === 'agent' ? null : maskPhone(t.target_phone), status: t.status, reason: t.reason, offeredAt: t.offered_at, answeredAt: t.answered_at, endedAt: t.ended_at, ringSeconds: t.ring_seconds, durationSeconds: t.duration_seconds,
      };
    },
    /** @param {string} businessId @param {{ agentId?: string, status?: string, callId?: string, limit?: number, cursor?: string }} [filters] */
    listTransfers(businessId, { agentId, status, callId, limit, cursor } = {}) {
      const rows = routing.transfers.find((t) => t.business_id === businessId && (!agentId || t.agent_id === agentId) && (!status || t.status === status) && (!callId || t.call_id === callId));
      const page = paginateNewest(rows, { limit, cursor }, (t) => t.offered_at);
      return { items: page.items.map(service.toPublicTransfer), nextCursor: page.nextCursor };
    },
    transfersForCall: (businessId, callId) => routing.transfers.find((t) => t.business_id === businessId && t.call_id === callId).sort((a, b) => a.position - b.position).map(service.toPublicTransfer),

    /** What an agent may see about a transferred call: the order, the first name and the outcome. Never the phone number. */
    contextFor(businessId, call) {
      const order = call.order_id ? services.orders.get(businessId, call.order_id) : null;
      if (!order) return null;
      return {
        orderNumber: order.external_order_id, status: order.status, items: (order.items ?? []).map((i) => ({ name: i.name, quantity: i.quantity })), totalMinor: Number(order.total_minor), currency: order.currency,
        customerFirstName: String(order.customer_name ?? '').split(/\s+/)[0] || null, language: order.customer_language, attempts: call.attempt_count,
      };
    },

    async myProfile({ businessId, userId }) {
      const agent = service.forUser(businessId, userId);
      if (!agent) return { agent: null };
      return { agent: service.toPublic(agent, services.businesses.get(businessId).timezone), policy: { wrapUpSeconds: policyOf(businessId).wrapUpSeconds } };
    },
    async setMyAvailability({ businessId, userId, available, actorUser }) {
      const agent = service.forUser(businessId, userId);
      if (!agent) throw new AppError('NOT_FOUND', 'No agent profile is linked to your account. Ask a supervisor to link one');
      return service.setAvailability({ businessId, agentId: agent.id, available, source: 'agent', actorUser });
    },
    myTransfers({ businessId, userId, role, limit = 20 }) {
      const agent = service.forUser(businessId, userId);
      if (!agent) return { items: [] };
      const withContext = roleHasPermission(role, 'customers.read.context');
      const rows = routing.transfers.find((t) => t.business_id === businessId && t.agent_id === agent.id).sort((a, b) => b.offered_at.localeCompare(a.offered_at)).slice(0, limit);
      return { items: rows.map((t) => { const call = services.calls.get(businessId, t.call_id); return { ...service.toPublicTransfer(t), callStatus: call?.status ?? null, outcome: call?.final_outcome ?? null, context: withContext && call ? service.contextFor(businessId, call) : null }; }) };
    },
    /** Open callback requests, with the number to call. The number is personal data, so each look is recorded in the audit log. */
    async myCallbacks({ businessId, actorUser }) {
      const open = services.calls.listCallbacks(businessId, { status: 'open' });
      if (open.length) await services.audit.recordPiiAccess({ businessId, actor: { userId: actorUser.id }, subjectType: 'callback_request', subjectId: 'open_list', fields: ['phone'], purpose: 'agent_callback' });
      return { items: open.map((c) => { const call = services.calls.get(businessId, c.callId); return { ...c, phone: call?.phone ?? null, overdue: c.dueAt < now() }; }) };
    },
    async completeMyCallback({ businessId, id, note, actorUser }) {
      return services.calls.completeCallback({ businessId, id, actorUser, note });
    },

    // ---- hooks used by the calls module (through core.services; modules never import each other)
    nextTarget: routing.nextTarget, offer: routing.offer, onTransferConnected: routing.onTransferConnected, onTransferFailed: routing.onTransferFailed, onCallEnded: routing.onCallEnded,

    /** Background sweep: end wrap-up, and release agents that a lost callback left ringing or busy. Safe to run often. */
    async tick() {
      const stamp = now();
      let changed = 0;
      await db.transaction(async () => {
        for (const p of presence.table.find((x) => x.state === 'WRAP_UP' && x.wrap_up_until && x.wrap_up_until <= stamp)) {
          const agent = agents.get(p.agent_id); if (!agent) continue;
          if (services.contactCenter?.dispositionPending(p)) continue; // Phase 8: the workspace asks for a disposition first (bounded by a grace period)
          presence.move(agent, 'wrap_up_done', { source: 'platform' }); changed += 1; swept.inc({ action: 'wrap_up_done' });
        }
        for (const p of presence.table.find((x) => x.state === 'RINGING' || x.state === 'BUSY')) {
          const agent = agents.get(p.agent_id); if (!agent) continue;
          const policy = policyOf(agent.business_id);
          const limitMs = p.state === 'RINGING' ? (policy.ringTimeoutSeconds + 90) * 1000 : config.ops.agentBusyMaxMinutes * 60_000;
          if (nowMs() - Date.parse(p.state_since) < limitMs) continue;
          routing.closeOpenFor(agent.id, 'released_by_sweep');
          presence.move(agent, 'reset', { source: 'platform', detail: { from: p.state, reason: 'no_news_from_provider' } }); changed += 1; swept.inc({ action: 'reset' });
        }
      });
      return changed;
    },

    /** Per-agent numbers for the analytics page. */
    stats(businessId, sinceMs) {
      const since = new Date(sinceMs).toISOString();
      const rows = routing.transfers.find((t) => t.business_id === businessId && t.offered_at >= since);
      const byAgent = new Map();
      for (const t of rows) {
        const key = t.agent_id ?? t.target_kind;
        const r = byAgent.get(key) ?? { agentId: t.agent_id, name: t.agent_id ? agents.get(t.agent_id)?.name ?? 'Removed agent' : t.target_kind === 'fallback_number' ? 'Fallback number' : 'Customer care number', offered: 0, connected: 0, missed: 0, ringSeconds: 0, talkSeconds: 0 };
        r.offered += 1;
        if (['connected', 'completed'].includes(t.status)) r.connected += 1;
        if (['no_answer', 'busy', 'failed'].includes(t.status)) r.missed += 1;
        r.ringSeconds += t.ring_seconds ?? 0; r.talkSeconds += t.duration_seconds ?? 0;
        byAgent.set(key, r);
      }
      const connected = rows.filter((t) => ['connected', 'completed'].includes(t.status));
      return {
        totals: { offered: rows.length, connected: connected.length, missed: rows.filter((t) => ['no_answer', 'busy', 'failed'].includes(t.status)).length, abandoned: rows.filter((t) => t.status === 'abandoned').length, averageRingSeconds: rows.length ? Math.round(rows.reduce((s, t) => s + (t.ring_seconds ?? 0), 0) / rows.length) : null, averageTalkSeconds: connected.length ? Math.round(connected.reduce((s, t) => s + (t.duration_seconds ?? 0), 0) / connected.length) : null },
        byAgent: [...byAgent.values()].map((r) => ({ ...r, averageRingSeconds: r.offered ? Math.round(r.ringSeconds / r.offered) : null, averageTalkSeconds: r.connected ? Math.round(r.talkSeconds / r.connected) : null })).sort((a, b) => b.offered - a.offered),
      };
    },
    counts(businessId) { return service.list(businessId).counts; },
  };
  return service;
}
