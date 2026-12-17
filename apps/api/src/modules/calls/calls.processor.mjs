import { AppError, FIXED_IVR } from '../../common/platform.mjs';
import { decideAfterAttempt } from '../../common/retry-policy.mjs';
import { fallbackPlan, nextPlan, startPlan, transferFailedPlan } from './ivr.mjs';
import { createWorkflowCallFlow } from './calls.flow.mjs';

const OUTCOME_OF = { 'call.no_answer': 'no_answer', 'call.busy': 'busy', 'call.failed': 'failed', 'call.rejected': 'rejected', 'call.invalid_number': 'invalid_number' };

/**
 * Provider callback processing (plan sections 6.2, 8.1, 17.2). Each callback is verified and normalised by the adapter, de-duplicated by its event id,
 * applied through the state machine, and answered with call-control instructions. Out-of-order, repeated and stale callbacks are recorded and never
 * move a call backwards. Provider outcome (what the network did) and customer response (what the customer pressed) are kept in separate fields.
 */
export function createCallProcessor(core, st, wf) {
  const { db, clock, services, metrics } = core;
  const received = metrics.counter('call_provider_events_total', 'Provider events by type and result', ['type', 'result']);
  const attemptOutcomes = metrics.counter('call_attempt_outcomes_total', 'Ended attempts by provider outcome', ['outcome']);
  const responses = metrics.counter('call_customer_responses_total', 'Customer responses', ['response']);
  const nowMs = () => clock.nowMs();
  const orderOf = (call) => (call.order_id ? services.orders.get(call.business_id, call.order_id) : null);

  /** Turn a plan into provider instructions. A prompt that cannot be produced makes the whole plan fail so the caller can switch to the fallback message. */
  function buildInstructions(call, account, plan, transfer = null) {
    const snap = call.snapshot; const caps = account.capabilities;
    const opts = { supportsTts: caps.supportsTts, supportsAudio: caps.supportsAudioPlayback, voice: snap.voice };
    const out = [];
    for (const item of plan) {
      if (item.say) { const r = services.voiceStudio.instructionsFor(snap, item.say, opts); if (r.error) return { error: r.error, slot: item.say }; out.push(...r.instructions); } else if (item.collect) {
        const r = services.voiceStudio.instructionsFor(snap, item.collect, opts); if (r.error) return { error: r.error, slot: item.collect };
        out.push({ type: 'collect_dtmf', digits: 1, validDigits: '123', timeoutSeconds: FIXED_IVR.menuTimeoutSeconds, prompt: r.instructions });
      } else if (item.transfer) {
        const whisper = services.contactCenter?.whisperFor({ call, account, route: transfer }) ?? null; // Phase 8: warm transfer, where the provider can do it
        out.push({ type: 'transfer', to: transfer?.phone ?? snap.transferNumber, timeoutSeconds: transfer?.timeoutSeconds ?? FIXED_IVR.transferTimeoutSeconds, callerId: snap.callerId ?? undefined, ...(whisper ? { warm: true, whisper } : {}) });
      }
      else if (item.hangup) out.push({ type: 'hangup' });
    }
    return { instructions: out };
  }

  const finish = (call, patch) => st.calls.update(call.id, { ...patch, updated_at: st.now() });
  // The built-in confirmation announces its own result. A workflow announces its result itself when the whole run ends, not when one call ends.
  const workflowDone = (call, outcome) => { if (call.purpose !== 'workflow_call') st.emit('workflow.completed', call, orderOf(call), { workflow: 'order_confirmation', outcome }); };

  /** An attempt ended: record duration and cost, and write the usage ledger. Runs once per attempt. */
  function endAttempt(call, attempt, { providerOutcome, customerResponse = undefined, durationSeconds, costMinor = null }) {
    if (attempt.ended_at) return attempt;
    const account = services.providers.getById(attempt.provider_account_id);
    const answered = providerOutcome === 'answered';
    const seconds = answered ? Math.max(Math.round(durationSeconds ?? 0), 0) : 0;
    const usage = services.usage.recordAttempt({ call, attempt, account, seconds, answered, providerCostMinor: costMinor });
    attemptOutcomes.inc({ outcome: providerOutcome });
    services.customers.markContacted(call.customer_id, st.now());
    return st.attempts.update(attempt.id, {
      provider_outcome: providerOutcome, customer_response: customerResponse ?? attempt.customer_response, ended_at: st.now(), duration_seconds: seconds, cost_minor: usage.costMinor, cost_source: usage.costSource, updated_at: st.now(),
    });
  }

  /** The attempt is over without a decisive customer response: apply the retry policy (docs/phase-0/03 outcome handling). */
  async function conclude(call, attempt, { providerOutcome, customerResponse = null, durationSeconds = 0, costMinor = null, source = 'provider' }) {
    const ended = endAttempt(call, attempt, { providerOutcome, customerResponse: customerResponse ?? undefined, durationSeconds, costMinor });
    const campaign = services.campaigns.get(call.business_id, call.campaign_id);
    const order = orderOf(call);
    const decision = decideAfterAttempt({ providerOutcome, customerResponse, attemptNo: call.attempt_count, maxAttempts: call.max_attempts, gapMinutes: campaign?.retry_gaps ?? {} });
    const base = { provider_outcome: providerOutcome, customer_response: customerResponse ?? call.customer_response };
    const at = st.now();
    const answered = providerOutcome === 'answered';
    let current = call;
    if (providerOutcome === 'no_answer') current = st.move(current, 'no_answer', { source, attemptId: attempt.id }).call;
    if (providerOutcome === 'busy') current = st.move(current, 'busy', { source, attemptId: attempt.id }).call;

    if (decision.action === 'retry') {
      const policy = services.contactPolicy.effective(call.business_id);
      const nextMs = nowMs() + Math.max(decision.gapMinutes, policy.minGapMinutes) * 60_000;
      current = st.move(current, 'retry_scheduled', { source: 'platform', attemptId: attempt.id, detail: { reason: decision.reason, gapMinutes: decision.gapMinutes }, patch: { ...base, hold_reason: null } }).call;
      st.scheduleJob(current, nextMs, 'retry');
      const data = { attempt: ended.attempt_no, provider_outcome: providerOutcome, will_retry: true, next_attempt_at: new Date(nextMs).toISOString() };
      st.emit(answered ? 'call.completed' : 'call.failed', current, order, answered ? { ...data, customer_response: customerResponse, duration_seconds: ended.duration_seconds } : data);
    } else if (decision.action === 'exhausted') {
      current = st.move(current, 'retries_exhausted', { source: 'platform', attemptId: attempt.id, detail: { reason: decision.reason }, patch: { ...base, final_outcome: decision.finalOutcome, completed_at: at } }).call;
      const data = { attempt: ended.attempt_no, provider_outcome: providerOutcome, will_retry: false };
      st.emit(answered ? 'call.completed' : 'call.failed', current, order, answered ? { ...data, customer_response: customerResponse, duration_seconds: ended.duration_seconds } : data);
      workflowDone(current, decision.finalOutcome);
    } else {
      current = st.move(current, 'provider_failed', { source, attemptId: attempt.id, detail: { reason: decision.reason }, patch: { ...base, final_outcome: decision.finalOutcome, review_reason: decision.reviewReason, completed_at: at } }).call;
      st.emit('call.failed', current, order, { attempt: ended.attempt_no, provider_outcome: providerOutcome, will_retry: false });
      workflowDone(current, decision.finalOutcome);
      await wf.flagForReview(current, decision.reviewReason ?? decision.reason);
    }
    return current;
  }

  /** The customer decided with the keypad. Returns the call after the state change. */
  async function applyDecision(call, attempt, response, plan, account) {
    const order = orderOf(call);
    const test = call.purpose === 'test_call';
    responses.inc({ response });
    st.attempts.update(attempt.id, { customer_response: response, step: response === 'agent' ? 'transfer' : 'ended', updated_at: st.now() });
    const orderEffect = async (trigger) => {
      if (test || !order) return 'skipped_test';
      try { await services.orders.transition({ businessId: call.business_id, orderId: order.id, actor: 'customer_ivr', trigger, correlationId: call.correlation_id }); return 'applied'; } catch (error) {
        if (error instanceof AppError && error.code === 'CONFLICT') return 'skipped_state_changed';
        throw error;
      }
    };
    const at = st.now();
    if (response === 'confirm' || response === 'cancel_request') {
      const effect = await orderEffect(response === 'confirm' ? 'dtmf_1' : 'dtmf_3');
      const outcome = response === 'confirm' ? 'confirmed' : 'cancellation_requested';
      const next = st.move(call, 'response_recorded', { source: 'customer', attemptId: attempt.id, detail: { response, orderEffect: effect }, patch: { customer_response: response, provider_outcome: 'answered', final_outcome: outcome, completed_at: at } }).call;
      workflowDone(next, outcome);
      return next;
    }
    // agent
    let next = st.move(call, 'transfer_requested', { source: 'customer', attemptId: attempt.id, detail: { response }, patch: { customer_response: 'agent', provider_outcome: 'answered' } }).call;
    if (!plan.some((p) => p.transfer)) next = await transferFailed(next, attempt, 'no_transfer_number');
    return next;
  }

  /** Nobody could take the transfer: a callback request is created and the order stays as it is (rule R-08). */
  async function transferFailed(call, attempt, reason) {
    const order = orderOf(call);
    services.agents.onTransferFailed({ call, attempt, reason }); // close the transfer log row and release the agent (does nothing when already closed)
    const dueMs = nowMs() + services.agents.policy(call.business_id).callbackDelayMinutes * 60_000; // owner decision: 60 minutes unless the routing policy says otherwise
    const next = st.move(call, 'transfer_failed_fallback', { source: 'platform', attemptId: attempt.id, detail: { reason }, patch: { final_outcome: 'agent_callback', completed_at: st.now() } }).call;
    st.attempts.update(attempt.id, { transfer_result: reason, updated_at: st.now() });
    wf.createCallback({ call: next, order, reason: 'agent_unavailable', dueAtMs: dueMs });
    st.emit('agent.requested', next, order, { attempt: attempt.attempt_no, transfer_result: 'failed', reason });
    st.emit('callback.scheduled', next, order, { callback_at: new Date(dueMs).toISOString(), reason: 'agent_unavailable' });
    workflowDone(next, 'agent_callback');
    return next;
  }

  /** Audio for a dynamic prompt could not be produced: play the static fallback message and flag the call (prompt P11). */
  async function audioUnavailable(call, attempt, account, why) {
    const fb = buildInstructions(call, account, fallbackPlan());
    const next = st.move(call, 'audio_unavailable', { source: 'platform', attemptId: attempt.id, detail: { why }, patch: { provider_outcome: 'answered', final_outcome: 'fallback_played', review_reason: 'audio_unavailable', completed_at: st.now() } }).call;
    st.attempts.update(attempt.id, { step: 'fallback', updated_at: st.now() });
    workflowDone(next, 'fallback_played');
    await wf.flagForReview(next, 'audio_unavailable', { why });
    return { call: next, instructions: fb.instructions ?? [{ type: 'hangup' }] };
  }

  const flow = createWorkflowCallFlow(core, st, { endAttempt, conclude, transferFailed, orderOf });

  const service = {
    /** @returns {Promise<{ applied: boolean, duplicate: boolean, instructions: any[] }>} */
    async processProviderEvent({ account, event }) {
      const result = await db.transaction(async () => {
        const attempt = event.clientReference ? st.attempts.findOne((a) => a.client_reference === event.clientReference) : st.attempts.findOne((a) => a.provider_account_id === account.id && a.provider_call_id === event.providerCallId);
        if (!attempt || attempt.provider_account_id !== account.id) { received.inc({ type: event.type, result: 'unknown_call' }); return { applied: false, duplicate: false, instructions: [] }; }
        const dedupeKey = `${account.id}:${event.eventId}`;
        const seen = st.events.findOne((e) => e.business_id === attempt.business_id && e.dedupe_key === dedupeKey);
        if (seen) { received.inc({ type: event.type, result: 'duplicate' }); return { applied: false, duplicate: true, instructions: seen.response?.instructions ?? [] }; }

        let call = st.calls.get(attempt.call_id);
        let fresh = attempt;
        if (!fresh.provider_call_id && event.providerCallId) fresh = st.attempts.update(fresh.id, { provider_call_id: event.providerCallId, updated_at: st.now() });
        const log = (applied, detail, instructions) => st.record(call, { type: 'provider_event', trigger: event.type, source: 'provider', attemptId: fresh.id, dedupeKey, applied, occurredAt: event.occurredAt, detail: { ...detail, digits: event.digits ?? undefined, reason: event.reason ?? undefined }, response: { instructions } });
        const done = (applied, detail, instructions = []) => { log(applied, detail, instructions); received.inc({ type: event.type, result: applied ? 'applied' : 'ignored' }); return { applied, duplicate: false, instructions }; };

        // A callback for an attempt that is no longer the current one (for example a call that was thought not to exist) is never acted on.
        const latest = st.currentAttempt(call.id);
        if (latest.id !== fresh.id) return done(false, { note: 'stale_attempt' }, event.type === 'call.answered' ? [{ type: 'hangup' }] : []);

        const stamp = st.now();
        const type = event.type;

        // Calls started by a workflow follow the workflow's own script instead of the fixed menu (docs/phase-5).
        if (call.purpose === 'workflow_call') { const r = await flow.handle({ call, attempt: fresh, account, event }); return done(r.applied, r.detail, r.instructions); }

        if (type === 'call.ringing') {
          if (call.status !== 'SUBMITTING') return done(false, { note: 'already_past' });
          call = st.move(call, 'call_ringing', { source: 'provider', attemptId: fresh.id }).call;
          st.attempts.update(fresh.id, { provider_status: 'ringing', started_at: fresh.started_at ?? stamp, updated_at: stamp });
          return done(true, {});
        }

        if (type === 'call.answered') {
          if (['SUBMITTING', 'RINGING'].includes(call.status)) {
            call = st.move(call, 'call_answered', { source: 'provider', attemptId: fresh.id, patch: { provider_outcome: 'answered' } }).call;
            st.attempts.update(fresh.id, { answered_at: stamp, provider_status: 'answered', updated_at: stamp });
            const { plan, state } = startPlan({ hasOrderNumber: call.snapshot.hasOrderNumber, playTestNotice: call.snapshot.playTestNotice });
            const built = buildInstructions(call, account, plan);
            call = st.move(call, 'ivr_started', { source: 'platform', attemptId: fresh.id }).call;
            st.attempts.update(fresh.id, { step: 'menu', ivr_state: state, updated_at: stamp });
            if (built.error) { const fb = await audioUnavailable(call, fresh, account, built.error); call = fb.call; return done(true, { note: 'audio_unavailable', why: built.error }, fb.instructions); }
            return done(true, { step: 'menu' }, built.instructions);
          }
          if (call.status === 'CANCELLED' || st.isTerminal(call)) return done(false, { note: 'call_already_final' }, [{ type: 'hangup' }]);
          return done(false, { note: 'already_answered' });
        }

        if (OUTCOME_OF[type]) {
          if (!['SUBMITTING', 'RINGING'].includes(call.status)) return done(false, { note: 'not_ringing' });
          call = await conclude(call, fresh, { providerOutcome: OUTCOME_OF[type], durationSeconds: 0, costMinor: event.costMinor ?? null });
          return done(true, { outcome: OUTCOME_OF[type], status: call.status });
        }

        // Phase 8: a customer waiting in the queue pressed the callback key, or the announce interval passed in silence
        if ((type === 'dtmf.collected' || type === 'dtmf.timeout') && call.status === 'TRANSFER_PENDING') {
          const turn = services.contactCenter?.queueTurn({ call, attempt: fresh, account, event }) ?? { handled: false };
          if (!turn.handled) return done(false, { note: 'no_transfer_pending' });
          if (turn.action === 'wait') return done(true, { queue: 'waiting' }, turn.instructions);
          if (turn.action === 'transfer') {
            const again = buildInstructions(call, account, [{ transfer: true }], turn.target);
            services.agents.offer({ call, attempt: fresh, target: turn.target });
            st.record(call, { type: 'note', source: 'platform', attemptId: fresh.id, detail: { note: 'queue_to_target', targetKind: turn.target.kind } });
            return done(true, { queue: 'to_target', targetKind: turn.target.kind }, again.instructions);
          }
          call = await transferFailed(call, fresh, turn.action === 'callback' ? 'queue_callback' : 'queue_timeout');
          const built = buildInstructions(call, account, transferFailedPlan());
          return done(true, { queue: turn.action }, built.instructions ?? [{ type: 'hangup' }]);
        }

        if (type === 'dtmf.collected' || type === 'dtmf.timeout') {
          if (call.status !== 'IN_PROGRESS') return done(false, { note: 'not_in_menu' });
          // Who would take the transfer: an available agent, then the fallback number, then the pinned customer care number (see agents.routing.mjs).
          const route = account.capabilities.supportsTransfer === true ? services.agents.nextTarget({ call, attemptId: fresh.id, campaign: { transfer_number: call.snapshot.transferNumber } }) : null;
          // Phase 8: the customer pressed 2 but no agent can take the call now and one could soon: wait in the queue (announcement, estimate, callback key)
          if (type === 'dtmf.collected' && String(event.digits ?? '').trim().startsWith('2') && route?.kind !== 'agent') {
            const held = services.contactCenter?.queueBegin({ call, attempt: fresh, account }) ?? null;
            if (held) {
              call = st.move(call, 'transfer_requested', { source: 'customer', attemptId: fresh.id, detail: { response: 'agent', queue: true }, patch: { customer_response: 'agent', provider_outcome: 'answered' } }).call;
              st.attempts.update(fresh.id, { customer_response: 'agent', step: 'transfer', updated_at: stamp });
              responses.inc({ response: 'agent' });
              return done(true, { response: 'agent', queue: 'waiting' }, held.instructions);
            }
          }
          const step = nextPlan({ state: fresh.ivr_state ?? { repeats: 0 }, event, canTransfer: Boolean(route) });
          const built = buildInstructions(call, account, step.plan, route);
          if (built.error) { const fb = await audioUnavailable(call, fresh, account, built.error); call = fb.call; return done(true, { note: 'audio_unavailable', why: built.error }, fb.instructions); }
          st.attempts.update(fresh.id, { ivr_state: step.state, updated_at: stamp });
          if (!step.done) return done(true, { step: 'menu_repeat', response: event.digits ?? 'timeout' }, built.instructions);
          if (['confirm', 'cancel_request', 'agent'].includes(step.response)) {
            call = await applyDecision(call, fresh, step.response, step.plan, account);
            if (step.response === 'agent' && route && call.status === 'TRANSFER_PENDING') services.agents.offer({ call, attempt: fresh, target: route });
            return done(true, { response: step.response, status: call.status }, built.instructions);
          }
          // The menu was repeated once and the customer still gave no valid answer: end the call; the retry policy runs when it ends.
          st.attempts.update(fresh.id, { customer_response: step.response, step: 'ended', updated_at: stamp });
          responses.inc({ response: step.response });
          return done(true, { response: step.response }, built.instructions);
        }

        if (type === 'transfer.connected') {
          if (call.status !== 'TRANSFER_PENDING') return done(false, { note: 'no_transfer_pending' });
          call = st.move(call, 'transfer_connected', { source: 'provider', attemptId: fresh.id, patch: { final_outcome: 'agent_transferred', completed_at: stamp } }).call;
          st.attempts.update(fresh.id, { transfer_result: 'connected', updated_at: stamp });
          services.agents.onTransferConnected({ call, attempt: fresh });
          st.emit('agent.requested', call, orderOf(call), { attempt: fresh.attempt_no, transfer_result: 'transferred' });
          workflowDone(call, 'agent_transferred');
          return done(true, {});
        }

        if (type === 'transfer.failed') {
          if (call.status !== 'TRANSFER_PENDING') return done(false, { note: 'no_transfer_pending' });
          services.agents.onTransferFailed({ call, attempt: fresh, reason: event.reason ?? 'failed' });
          // Nobody took it: try the next target (another agent, the fallback number, the customer care number) before giving up on the transfer.
          const next = account.capabilities.supportsTransfer === true ? services.agents.nextTarget({ call, attemptId: fresh.id, campaign: { transfer_number: call.snapshot.transferNumber } }) : null;
          if (next) {
            const again = buildInstructions(call, account, [{ transfer: true }], next);
            services.agents.offer({ call, attempt: fresh, target: next });
            st.record(call, { type: 'note', source: 'platform', attemptId: fresh.id, detail: { note: 'transfer_next_target', position: next.position, targetKind: next.kind } });
            return done(true, { transfer: 'next_target', position: next.position }, again.instructions);
          }
          call = await transferFailed(call, fresh, event.reason ?? 'failed');
          const built = buildInstructions(call, account, transferFailedPlan());
          return done(true, { transfer: 'failed' }, built.instructions ?? [{ type: 'hangup' }]);
        }

        if (type === 'call.ended') {
          if (fresh.ended_at) { if (!fresh.duration_seconds && event.durationSeconds) st.attempts.update(fresh.id, { duration_seconds: event.durationSeconds, updated_at: stamp }); return done(false, { note: 'already_ended' }); }
          const seconds = event.durationSeconds ?? 0;
          if (call.status === 'TRANSFER_PENDING') call = await transferFailed(call, fresh, 'customer_hangup');
          if (st.isTerminal(call)) {
            if (call.final_outcome === 'agent_transferred') services.agents.onCallEnded({ call, attempt: fresh }); // the bridged conversation is over: close the log row, agent to wrap-up
            const ended = endAttempt(call, fresh, { providerOutcome: call.provider_outcome === 'answered' || fresh.answered_at ? 'answered' : 'failed', durationSeconds: seconds, costMinor: event.costMinor ?? null });
            if (fresh.answered_at) st.emit('call.completed', call, orderOf(call), { attempt: ended.attempt_no, provider_outcome: 'answered', customer_response: ended.customer_response, duration_seconds: ended.duration_seconds, will_retry: false });
            return done(true, { final: call.status });
          }
          const answered = Boolean(fresh.answered_at) || ['ANSWERED', 'IN_PROGRESS'].includes(call.status);
          call = await conclude(call, fresh, { providerOutcome: answered ? 'answered' : 'failed', customerResponse: answered ? (fresh.customer_response ?? 'hangup') : null, durationSeconds: seconds, costMinor: event.costMinor ?? null });
          return done(true, { status: call.status });
        }

        return done(false, { note: 'unsupported_event' });
      });
      services.outbox.kick();
      return result;
    },

    /** The provider no longer reports this call and nothing arrived for a long time: close the attempt as if the line had dropped. */
    async closeStuck(callId, attemptId) {
      await db.transaction(async () => {
        const call = st.calls.get(callId); const attempt = st.attempts.get(attemptId);
        if (!call || !attempt || attempt.ended_at) return;
        const seconds = attempt.answered_at ? Math.max(Math.round((Date.parse(call.updated_at) - Date.parse(attempt.answered_at)) / 1000), 0) : 0;
        st.record(call, { type: 'note', source: 'platform', attemptId, detail: { note: 'closed_by_reconciliation' } });
        if (st.isTerminal(call)) {
          if (call.final_outcome === 'agent_transferred') services.agents.onCallEnded({ call, attempt });
          endAttempt(call, attempt, { providerOutcome: attempt.answered_at ? 'answered' : 'failed', durationSeconds: seconds }); return;
        }
        let current = call;
        if (current.status === 'TRANSFER_PENDING') current = await transferFailed(current, attempt, 'lost_contact');
        if (st.isTerminal(current)) { endAttempt(current, attempt, { providerOutcome: 'answered', durationSeconds: seconds }); return; }
        const answered = Boolean(attempt.answered_at) || ['ANSWERED', 'IN_PROGRESS'].includes(current.status);
        await conclude(current, attempt, { providerOutcome: answered ? 'answered' : 'failed', customerResponse: answered ? (attempt.customer_response ?? 'hangup') : null, durationSeconds: seconds, source: 'platform' });
      });
      services.outbox.kick();
    },
  };
  void finish;
  return service;
}
