import { newId } from '../../common/platform.mjs';
import { inWindow, localParts, parseHm, startOfLocalDayMs } from '../../common/time-zone.mjs';

const REASON_STATUS = { busy: 'busy', no_answer: 'no_answer', customer_hangup: 'abandoned', lost_contact: 'abandoned', no_transfer_number: 'failed' };

/** Is the agent inside the working schedule at `ms`? A schedule that is not enabled means always on schedule. */
export function onSchedule(schedule, timeZone, ms) {
  if (!schedule?.enabled) return true;
  const p = localParts(ms, timeZone);
  const days = schedule.days?.length ? schedule.days : [0, 1, 2, 3, 4, 5, 6];
  const start = parseHm(schedule.start); const end = parseHm(schedule.end);
  if (start === null || end === null || !days.includes(p.weekday)) return false;
  return inWindow(p.minutesOfDay, start, end);
}

/**
 * Transfer routing (plan section 4.8, initial scope). When a customer presses 2 the platform offers the call to an available agent (round robin or least
 * busy), then to the next one if nobody answers, then to the fallback number, then to the campaign's customer care number. Only when every target has been
 * tried does the existing fallback run: a callback request. Targets are recomputed after each failure, so a stale plan is never followed.
 */
export function createAgentRouting(core, { presence, policyOf, agentRows }) {
  const { db, clock, services, metrics } = core;
  const transfers = db.table('agent_transfers');
  const now = () => clock.now().toISOString();
  const nowMs = () => clock.nowMs();
  const outcomes = metrics.counter('agent_transfers_total', 'Transfer targets by result', ['kind', 'status']);

  const tried = (attemptId) => transfers.find((t) => t.attempt_id === attemptId).sort((a, b) => a.position - b.position);
  const current = (attemptId) => tried(attemptId).filter((t) => t.status === 'ringing' || t.status === 'connected').slice(-1)[0] ?? null;

  const routing = {
    transfers,
    triedFor: tried,

    /** The next target to try for this attempt, or null when everything has been tried. A pure query: nothing is reserved. */
    nextTarget({ call, attemptId, campaign }) {
      const policy = policyOf(call.business_id);
      const done = tried(attemptId);
      const phones = new Set(done.map((t) => t.target_phone));
      const agentsTried = done.filter((t) => t.target_kind === 'agent');
      const timeZone = services.businesses.get(call.business_id).timezone;
      const position = done.length;
      if (agentsTried.length < policy.maxAgentsPerCall) {
        const dayStart = startOfLocalDayMs(nowMs(), timeZone);
        const candidates = agentRows(call.business_id)
          .filter((a) => a.status === 'active' && a.accepts_transfers && !agentsTried.some((t) => t.agent_id === a.id) && !phones.has(a.phone))
          .map((a) => ({ a, p: presence.forAgent(a.id) }))
          .filter(({ a, p }) => p?.state === 'AVAILABLE' && onSchedule(a.schedule, timeZone, nowMs()))
          .map((x) => ({ ...x, today: transfers.count((t) => t.agent_id === x.a.id && Date.parse(t.offered_at) >= dayStart) }));
        candidates.sort((x, y) => {
          const byTime = (x.p.last_offered_at ?? '').localeCompare(y.p.last_offered_at ?? '');
          return policy.strategy === 'least_busy' ? x.today - y.today || byTime : byTime;
        });
        const ordered = services.contactCenter ? services.contactCenter.orderCandidates(call, candidates) : candidates; // Phase 8: skill routing
        if (ordered.length) { const { a } = ordered[0]; return { kind: 'agent', agentId: a.id, phone: a.phone, label: a.name, position, timeoutSeconds: policy.ringTimeoutSeconds }; }
      }
      if (policy.fallbackNumber && !phones.has(policy.fallbackNumber)) return { kind: 'fallback_number', agentId: null, phone: policy.fallbackNumber, label: 'Fallback number', position, timeoutSeconds: policy.ringTimeoutSeconds };
      if (policy.useCampaignNumber && campaign?.transfer_number && !phones.has(campaign.transfer_number)) return { kind: 'campaign_number', agentId: null, phone: campaign.transfer_number, label: 'Customer care number', position, timeoutSeconds: policy.ringTimeoutSeconds };
      return null;
    },

    /** Reserve the target for this attempt: write the transfer log row and, for an agent, move the agent to ringing. Runs inside the call's transaction. */
    offer({ call, attempt, target }) {
      const stamp = now();
      const row = transfers.insert({
        id: newId(), business_id: call.business_id, environment: call.environment, call_id: call.id, attempt_id: attempt.id, agent_id: target.agentId, target_kind: target.kind, target_phone: target.phone, position: target.position,
        status: 'ringing', reason: null, offered_at: stamp, answered_at: null, ended_at: null, ring_seconds: null, duration_seconds: null, created_at: stamp, updated_at: stamp,
      });
      if (target.agentId) {
        const agent = services.agents.getRow(call.business_id, target.agentId);
        presence.move(agent, 'transfer_offered', { callId: call.id, detail: { position: target.position }, patch: { current_call_id: call.id, current_transfer_id: row.id, last_offered_at: stamp } });
      }
      return row;
    },

    onTransferConnected({ call, attempt }) {
      const row = tried(attempt.id).filter((t) => t.status === 'ringing').slice(-1)[0];
      if (!row) return null;
      const stamp = now();
      const updated = transfers.update(row.id, { status: 'connected', answered_at: stamp, ring_seconds: Math.max(Math.round((nowMs() - Date.parse(row.offered_at)) / 1000), 0), updated_at: stamp });
      outcomes.inc({ kind: row.target_kind, status: 'connected' });
      if (row.agent_id) presence.move(services.agents.getRow(call.business_id, row.agent_id), 'transfer_connected', { source: 'provider', callId: call.id, patch: { last_connected_at: stamp } });
      return updated;
    },

    /** The target did not take the call, or the customer hung up while it rang. Safe to repeat: with no ringing row nothing happens. */
    onTransferFailed({ call, attempt, reason }) {
      services.contactCenter?.onTransferEnded({ call, attempt, reason }); // Phase 8: a customer still waiting in the queue leaves it
      const row = tried(attempt.id).filter((t) => t.status === 'ringing').slice(-1)[0];
      if (!row) return null;
      const status = REASON_STATUS[reason] ?? 'failed';
      const stamp = now();
      const updated = transfers.update(row.id, { status, reason: String(reason ?? 'failed').slice(0, 80), ended_at: stamp, ring_seconds: Math.max(Math.round((nowMs() - Date.parse(row.offered_at)) / 1000), 0), updated_at: stamp });
      outcomes.inc({ kind: row.target_kind, status });
      if (row.agent_id) presence.move(services.agents.getRow(call.business_id, row.agent_id), status === 'abandoned' ? 'transfer_abandoned' : 'transfer_missed', { source: status === 'abandoned' ? 'customer' : 'provider', callId: call.id, detail: { reason } });
      return updated;
    },

    /** The bridged conversation ended: close the log row and move the agent to wrap-up (or straight back to available). */
    onCallEnded({ call, attempt }) {
      const row = tried(attempt.id).filter((t) => t.status === 'connected' && !t.ended_at).slice(-1)[0];
      if (!row) return null;
      const stamp = now();
      const updated = transfers.update(row.id, { status: 'completed', ended_at: stamp, duration_seconds: Math.max(Math.round((nowMs() - Date.parse(row.answered_at ?? row.offered_at)) / 1000), 0), updated_at: stamp });
      outcomes.inc({ kind: row.target_kind, status: 'completed' });
      if (row.agent_id) {
        const wrap = policyOf(call.business_id).wrapUpSeconds;
        const agent = services.agents.getRow(call.business_id, row.agent_id);
        if (wrap > 0) presence.move(agent, 'call_ended', { source: 'provider', callId: call.id, patch: { wrap_up_until: new Date(nowMs() + wrap * 1000).toISOString() } });
        else presence.move(agent, 'call_ended_no_wrap_up', { source: 'provider', callId: call.id });
      }
      return updated;
    },

    /** Close the open log row of an agent that was reset by hand or by the sweep. */
    closeOpenFor(agentId, reason) {
      const open = transfers.find((t) => t.agent_id === agentId && ['ringing', 'connected'].includes(t.status));
      const stamp = now();
      for (const t of open) transfers.update(t.id, { status: t.status === 'connected' ? 'completed' : 'failed', reason, ended_at: stamp, updated_at: stamp });
      return open.length;
    },
  };
  void current;
  return routing;
}
