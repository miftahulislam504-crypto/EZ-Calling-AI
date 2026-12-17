import { CALL_TERMINAL_STATES, findCallTransition, maskPhone, newId } from '../../common/platform.mjs';
import { orderedId } from '../../common/ordered-id.mjs';

/**
 * Shared helpers of the calls module: state transitions through the server-side table, the append-only call event log, outbound platform events
 * and public views. A provider callback never writes a state directly; it is translated into a trigger and applied here, so an out-of-order or
 * repeated callback is recorded and cannot move a call backwards.
 */
export function createCallState(core) {
  const { db, clock, metrics, services } = core;
  const calls = db.table('calls');
  const events = db.table('call_events');
  const jobs = db.table('call_jobs');
  const attempts = db.table('call_attempts');
  const now = () => clock.now().toISOString();
  const transitions = metrics.counter('call_state_transitions_total', 'Call state transitions', ['to']);
  const refused = metrics.counter('call_transitions_refused_total', 'Transitions refused by the state machine', ['from', 'trigger']);

  const s = {
    calls, events, jobs, attempts, now,

    /** Append one entry to the call history. */
    record(call, { type, trigger = null, source, attemptId = null, dedupeKey = null, applied = true, detail = {}, response = null, from = null, to = null, occurredAt = now() }) {
      return events.insert({
        id: orderedId(), business_id: call.business_id, call_id: call.id, attempt_id: attemptId, type, from_state: from, to_state: to, trigger, source, dedupe_key: dedupeKey, applied, detail, response, occurred_at: occurredAt, created_at: now(),
      });
    },

    /**
     * Apply `trigger` to the call. Not allowed from the current state: nothing changes and the refusal is recorded.
     * @returns {{ applied: boolean, call: any }}
     */
    move(call, trigger, { source = 'platform', attemptId = null, detail = {}, patch = {}, dedupeKey = null } = {}) {
      const t = findCallTransition(call.status, trigger);
      if (!t) {
        refused.inc({ from: call.status, trigger });
        s.record(call, { type: 'state_change', trigger, source, attemptId, applied: false, from: call.status, to: call.status, detail: { ...detail, refused: true }, dedupeKey });
        return { applied: false, call };
      }
      const next = calls.update(call.id, { status: t.to, updated_at: now(), ...patch });
      transitions.inc({ to: t.to });
      s.record(call, { type: 'state_change', trigger, source, attemptId, applied: true, from: call.status, to: t.to, detail, dedupeKey });
      return { applied: true, call: next };
    },

    isTerminal: (call) => CALL_TERMINAL_STATES.includes(call.status),

    /** Queue an event for the business's webhooks (plan 11.2). Test calls are internal and are not announced. Runs inside the caller's transaction. */
    emit(type, call, order, data) {
      if (call.purpose === 'test_call' || !order) return;
      services.outbox.enqueue({ businessId: call.business_id, environment: call.environment, type, aggregateType: 'call', aggregateId: call.id, correlationId: call.correlation_id, data: { order_id: order.external_order_id, call_id: call.id, ...data } });
    },

    /** Replace the waiting job of a call with a new one at `runAtMs`. Job numbers count dial tries, one per job. */
    scheduleJob(call, runAtMs, reason) {
      const stamp = now();
      const runAt = new Date(runAtMs).toISOString();
      const last = jobs.find((j) => j.call_id === call.id).sort((a, b) => b.attempt_no - a.attempt_no)[0];
      for (const j of jobs.find((x) => x.call_id === call.id && ['scheduled', 'claimed'].includes(x.status))) jobs.update(j.id, { status: 'done', updated_at: stamp });
      jobs.insert({ id: newId(), business_id: call.business_id, call_id: call.id, attempt_no: (last?.attempt_no ?? 0) + 1, run_at: runAt, status: 'scheduled', reason, claimed_by: null, claimed_at: null, locked_until: null, created_at: stamp, updated_at: stamp });
      calls.update(call.id, { next_attempt_at: runAt, updated_at: stamp });
    },

    attemptsOf: (callId) => attempts.find((a) => a.call_id === callId).sort((a, b) => a.attempt_no - b.attempt_no),
    currentAttempt: (callId) => s.attemptsOf(callId).slice(-1)[0] ?? null,
    jobFor: (callId) => jobs.find((j) => j.call_id === callId).sort((a, b) => b.attempt_no - a.attempt_no)[0] ?? null,

    toPublic(c) {
      const snap = c.snapshot ?? {};
      return {
        id: c.id, environment: c.environment, purpose: c.purpose, status: c.status, orderId: c.order_id, externalOrderId: snap.order?.externalId ?? null, campaignId: c.campaign_id, phone: c.phone ? maskPhone(c.phone) : null,
        attemptCount: c.attempt_count, maxAttempts: c.max_attempts, providerOutcome: c.provider_outcome, customerResponse: c.customer_response, finalOutcome: c.final_outcome, holdReason: c.hold_reason, reviewReason: c.review_reason,
        scheduledFor: c.scheduled_for, nextAttemptAt: c.next_attempt_at, lastAttemptAt: c.last_attempt_at, completedAt: c.completed_at, createdAt: c.created_at, updatedAt: c.updated_at,
      };
    },
    toPublicAttempt: (a) => ({
      id: a.id, attemptNo: a.attempt_no, providerAccountId: a.provider_account_id, submitState: a.submit_state, step: a.step, providerOutcome: a.provider_outcome, customerResponse: a.customer_response, transferResult: a.transfer_result,
      startedAt: a.started_at, answeredAt: a.answered_at, endedAt: a.ended_at, durationSeconds: a.duration_seconds, costMinor: a.cost_minor, costSource: a.cost_source, error: a.error,
    }),
    toPublicEvent: (e) => ({ id: e.id, type: e.type, from: e.from_state, to: e.to_state, trigger: e.trigger, source: e.source, applied: e.applied, detail: e.detail, attemptId: e.attempt_id, occurredAt: e.occurred_at }),
  };
  return s;
}
