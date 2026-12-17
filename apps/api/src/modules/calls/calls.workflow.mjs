import { AppError, CALL_ACTIVE_STATES, DEFAULT_RETRY_POLICY, newId, normalizePhone } from '../../common/platform.mjs';

const WAITING = ['SCHEDULED', 'QUEUED', 'SUBMITTING'];
const SAMPLE_ORDER = Object.freeze({ external_order_id: 'TEST-1001', items: [{ name: 'Sample product', quantity: 1 }], total_minor: 120_000, currency: 'BDT' });

/**
 * Starting and stopping the confirmation workflow (plan sections 8.2, 20 Phase 3). One active confirmation call per order (rules R-03, E-02).
 * A website event that leaves the order outside "waiting for confirmation" stops the call (rules R-01, R-02).
 */
export function createCallWorkflow(core, st) {
  const { db, clock, queue, services, metrics } = core;
  const callbacks = db.table('callback_requests');
  const orders = () => services.orders;
  const nowMs = () => clock.nowMs();
  const created = metrics.counter('calls_created_total', 'Calls created by purpose', ['purpose']);

  const activeFor = (orderId, purpose = 'order_confirmation') => st.calls.findOne((c) => c.order_id === orderId && c.purpose === purpose && !st.isTerminal(c));

  const wf = {
    activeFor,

    /** Insert the call, its first job and the first history entry. Runs inside a transaction. */
    /** @param {{ order: any, campaign: any, customer: any, purpose: string, scheduledForMs: number, createdBy?: string | null, correlationId?: string | null, phone?: string | null, maxAttempts?: number, snapshot?: any }} input */
    createCall({ order, campaign, customer, purpose, scheduledForMs, createdBy = null, correlationId = null, phone, maxAttempts, snapshot = {} }) {
      const stamp = st.now();
      const runAt = new Date(scheduledForMs).toISOString();
      const call = st.calls.insert({
        id: newId(), business_id: campaign.business_id, environment: campaign.environment, campaign_id: campaign.id, order_id: order?.id ?? null, customer_id: customer?.id ?? null, purpose, status: 'SCHEDULED', phone: phone ?? null,
        snapshot: { order: order ? { externalId: order.external_order_id } : null, priority: snapshot.workflow?.priority ?? campaign.settings?.priority ?? 'normal', ...snapshot }, attempt_count: 0, max_attempts: maxAttempts ?? campaign.max_attempts ?? DEFAULT_RETRY_POLICY.maxAttempts, provider_outcome: null, customer_response: null, final_outcome: null,
        hold_reason: null, review_reason: null, scheduled_for: runAt, next_attempt_at: runAt, last_attempt_at: null, completed_at: null, correlation_id: correlationId, created_by: createdBy, created_at: stamp, updated_at: stamp,
      });
      st.jobs.insert({ id: newId(), business_id: call.business_id, call_id: call.id, attempt_no: 1, run_at: runAt, status: 'scheduled', reason: 'initial', claimed_by: null, claimed_at: null, locked_until: null, created_at: stamp, updated_at: stamp });
      st.record(call, { type: 'state_change', trigger: 'created', source: createdBy ? 'user' : 'platform', applied: true, from: null, to: 'SCHEDULED', detail: { scheduledFor: runAt, purpose } });
      created.inc({ purpose });
      st.emit('call.scheduled', call, order, { scheduled_for: runAt, attempt: 1 });
      return call;
    },

    /** Stop a call that can never be dialed (invalid number): finish it as stopped and flag it for review. */
    stopWithReview(call, { reason, outcome = 'stopped' }) {
      const done = st.move(call, 'stopped', { patch: { final_outcome: outcome, review_reason: reason, completed_at: st.now() }, detail: { reason } });
      const job = st.jobFor(call.id);
      if (job && ['scheduled', 'claimed'].includes(job.status)) st.jobs.update(job.id, { status: 'cancelled', reason, updated_at: st.now() });
      return done.call;
    },

    async flagForReview(call, reason, payload = {}) {
      await services.deadLetters.record({ businessId: call.business_id, source: 'call', referenceId: call.id, eventType: 'call.review', reason: `Call needs review: ${reason}`, payload: { callId: call.id, orderId: call.order_id, reason, ...payload }, attempts: call.attempt_count });
    },

    /** Start the confirmation call for an order. Runs inside the caller's transaction. */
    async startConfirmation({ order, campaign, consent = null, delayMs, createdBy = null, correlationId = null }) {
      const existing = activeFor(order.id);
      if (existing) return existing;
      const policy = services.contactPolicy.effective(order.business_id);
      const customer = services.customers.upsertFromOrder({ businessId: order.business_id, order, consent, requireExplicitConsent: policy.requireExplicitConsent });
      const placed = order.placed_at ? Date.parse(order.placed_at) : nowMs();
      const scheduledFor = Math.max(nowMs(), (Number.isFinite(placed) ? placed : nowMs()) + delayMs);
      const call = wf.createCall({ order, campaign, customer, purpose: 'order_confirmation', scheduledForMs: scheduledFor, createdBy, correlationId, phone: order.phone_status === 'valid' ? order.customer_phone : null });
      if (order.phone_status !== 'valid' || !order.customer_phone) {
        const stopped = wf.stopWithReview(call, { reason: 'invalid_number' });
        await wf.flagForReview(stopped, 'invalid_number');
        return stopped;
      }
      if (order.status === 'PENDING') await orders().transition({ businessId: order.business_id, orderId: order.id, actor: 'platform', trigger: 'confirmation_workflow_started', correlationId });
      return call;
    },

    /** Hook called by event ingestion after an order event was applied (inside the ingestion transaction). */
    async onOrderProjected({ eventRow, result }) {
      const order = result?.order;
      if (!order) return;
      if (!['PENDING', 'CONFIRMATION_PENDING'].includes(order.status)) { wf.cancelActiveForOrder(order, `order_${order.status.toLowerCase()}`); return; }
      if (order.status !== 'PENDING' || !result.created) return;
      const campaign = services.campaigns.activeFor(order.business_id, order.environment);
      if (!campaign || campaign.trigger_event !== 'order.created') return;
      await wf.startConfirmation({ order, campaign, consent: eventRow?.payload?.data?.customer?.consent ?? null, delayMs: campaign.delay_minutes * 60_000, correlationId: eventRow?.correlation_id ?? null });
    },

    /** The order left "waiting for confirmation": cancel waiting and early-stage calls (rules R-01, R-02). Calls already talking to the customer finish. */
    cancelActiveForOrder(order, reason) {
      for (const call of st.calls.find((c) => c.order_id === order.id && c.purpose === 'order_confirmation' && !st.isTerminal(c))) {
        if (!['SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING'].includes(call.status)) continue;
        wf.cancelInternal(call, { reason, source: 'platform' });
      }
    },

    /** Cancel one call that has not been answered yet. A call already placed at the provider is hung up by a queued job. */
    cancelInternal(call, { reason, source = 'platform', finalOutcome = 'cancelled', patch = {} }) {
      const attempt = st.currentAttempt(call.id);
      const done = st.move(call, 'cancelled', { source, patch: { final_outcome: finalOutcome, hold_reason: reason, completed_at: st.now(), next_attempt_at: null, ...patch }, detail: { reason } });
      if (!done.applied) return done.call;
      for (const job of st.jobs.find((j) => j.call_id === call.id && ['scheduled', 'claimed'].includes(j.status))) st.jobs.update(job.id, { status: 'cancelled', reason, updated_at: st.now() });
      if (attempt && attempt.provider_call_id && !attempt.ended_at) queue.add('calls.end', { attemptId: attempt.id }, { jobId: `calls.end:${attempt.id}`, attempts: 3, backoff: { type: 'fixed', delayMs: 2000 } });
      return done.call;
    },

    /** An opt-out was recorded: stop calls waiting for this number (rule R-04). */
    async cancelWaitingForPhone({ businessId, phone, reason, essentialOnly }) {
      let count = 0;
      for (const call of st.calls.find((c) => c.business_id === businessId && c.phone === phone && ['SCHEDULED', 'QUEUED'].includes(c.status))) {
        const campaign = services.campaigns.get(businessId, call.campaign_id);
        if (essentialOnly && campaign?.essential) continue;
        if (call.purpose === 'test_call') continue;
        wf.cancelInternal(call, { reason, finalOutcome: 'blocked' }); count += 1;
      }
      return count;
    },

    async cancelCall({ businessId, callId, actorUser, reason = 'cancelled_by_user' }) {
      return db.transaction(async () => {
        const call = st.calls.get(callId);
        if (!call || call.business_id !== businessId) throw new AppError('NOT_FOUND', 'Call not found');
        if (st.isTerminal(call)) throw new AppError('CONFLICT', 'This call has already finished');
        if (!['SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING'].includes(call.status)) throw new AppError('CONFLICT', 'The customer is on the line. The call can be cancelled once it ends or before it is answered');
        const updated = wf.cancelInternal(call, { reason, source: 'user' });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'call.cancelled', targetType: 'call', targetId: callId, metadata: { reason } });
        return st.toPublic(updated);
      });
    },

    /** A person has looked at a call that needed review and accepts the outcome: clear the flag, close its dead letter and keep a note in the history. */
    async resolveReview({ businessId, callId, actorUser, note = null }) {
      return db.transaction(async () => {
        const call = st.calls.get(callId);
        if (!call || call.business_id !== businessId) throw new AppError('NOT_FOUND', 'Call not found');
        if (!call.review_reason) throw new AppError('CONFLICT', 'This call does not need review');
        st.record(call, { type: 'note', source: 'user', detail: { note: 'review_resolved', reviewReason: call.review_reason, text: note ? String(note).slice(0, 300) : null, by: actorUser.id } });
        const updated = st.calls.update(callId, { review_reason: null, updated_at: st.now() });
        services.deadLetters.resolveFor({ businessId, source: 'call', referenceId: callId, status: 'dismissed', userId: actorUser.id });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'call.review_resolved', targetType: 'call', targetId: callId, metadata: { reason: call.review_reason } });
        return st.toPublic(updated);
      });
    },

    /**
     * Queue drain (plan 16.3): cancel every call that is waiting and has not been placed yet, for one environment. `dryRun` only counts.
     * Calls already ringing or in conversation are left alone. Test calls are included because they are waiting too.
     */
    async drainWaiting({ businessId, environment, reason = 'drained_by_user', dryRun = false, actorUser }) {
      return db.transaction(async () => {
        const waiting = st.calls.find((c) => c.business_id === businessId && c.environment === environment && ['SCHEDULED', 'QUEUED'].includes(c.status));
        if (dryRun) return { dryRun: true, count: waiting.length };
        for (const call of waiting) wf.cancelInternal(call, { reason, source: 'user' });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'calls.drained', targetType: 'workspace', targetId: businessId, metadata: { environment, count: waiting.length, reason } });
        return { dryRun: false, count: waiting.length };
      });
    },

    async retryNow({ businessId, callId, actorUser }) {
      return db.transaction(async () => {
        const call = st.calls.get(callId);
        if (!call || call.business_id !== businessId) throw new AppError('NOT_FOUND', 'Call not found');
        if (call.status !== 'SCHEDULED') throw new AppError('CONFLICT', 'Only a call that is waiting can be started now');
        const job = st.jobFor(callId);
        const stamp = st.now();
        if (job && job.status === 'scheduled') st.jobs.update(job.id, { run_at: stamp, updated_at: stamp });
        st.calls.update(callId, { next_attempt_at: stamp, hold_reason: null, updated_at: stamp });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'call.started_now', targetType: 'call', targetId: callId, metadata: {} });
        return st.toPublic(st.calls.get(callId));
      }).then((r) => { services.calls.kick(); return r; });
    },

    /** Manual start (or restart) of the confirmation call for an order. The call still passes every pre-call check. */
    async startForOrder({ businessId, orderId, actorUser, delayMinutes = 0 }) {
      await services.campaigns.list(businessId);
      const result = await db.transaction(async () => {
        const order = orders().get(businessId, orderId);
        if (!order) throw new AppError('NOT_FOUND', 'Order not found');
        if (!['PENDING', 'CONFIRMATION_PENDING'].includes(order.status)) throw new AppError('CONFLICT', 'Only an order that is waiting for confirmation can be called');
        const campaign = services.campaigns.anyFor(businessId, order.environment);
        if (!campaign || campaign.status === 'draft') throw new AppError('CONFLICT', 'Activate the order confirmation campaign for this environment first');
        if (activeFor(order.id)) throw new AppError('CONFLICT', 'A confirmation call is already active for this order');
        const call = await wf.startConfirmation({ order, campaign, delayMs: delayMinutes * 60_000, createdBy: actorUser?.id ?? null });
        // delay is measured from now for a manual start
        if (delayMinutes === 0) { const stamp = st.now(); const job = st.jobFor(call.id); if (job?.status === 'scheduled') st.jobs.update(job.id, { run_at: stamp, updated_at: stamp }); st.calls.update(call.id, { scheduled_for: stamp, next_attempt_at: stamp }); }
        if (actorUser) await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'call.started_manually', targetType: 'call', targetId: call.id, metadata: { orderId } });
        return st.calls.get(call.id);
      });
      services.calls.kick();
      return st.toPublic(result);
    },

    async replayFromDeadLetter({ businessId, callId, actorUser }) {
      const call = st.calls.get(callId);
      if (!call || call.business_id !== businessId) throw new AppError('NOT_FOUND', 'Call not found');
      try {
        const next = await wf.startForOrder({ businessId, orderId: call.order_id, actorUser });
        return { status: 'started', callId: next.id };
      } catch (error) {
        if (error instanceof AppError) return { status: 'failed', error: { message: error.message } };
        throw error;
      }
    },

    /** A test call with a sample order. The sandbox simulates it; a live provider calls the number given, which the user confirms is their own. */
    async testCall({ businessId, campaignId, actorUser, phone, scenario, ownNumber }) {
      const campaign = services.campaigns.get(businessId, campaignId);
      if (!campaign) throw new AppError('NOT_FOUND', 'Campaign not found');
      const n = normalizePhone(phone);
      if (!n.valid) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'phone', message: 'must be a valid phone number' }] });
      if (campaign.environment === 'live' && !ownNumber) throw new AppError('VALIDATION_FAILED', undefined, { details: [{ path: 'ownNumber', message: 'confirm that this is your own number' }] });
      if (!services.campaigns.readiness(businessId, campaign).ready) throw new AppError('CONFLICT', 'Add a voice provider account for this environment first');
      const call = await db.transaction(async () => {
        const row = wf.createCall({ order: null, campaign, customer: null, purpose: 'test_call', scheduledForMs: nowMs(), createdBy: actorUser.id, phone: n.e164, maxAttempts: 1, snapshot: { test: true, scenario: scenario ?? null, sampleOrder: SAMPLE_ORDER } });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'call.test_placed', targetType: 'call', targetId: row.id, metadata: { environment: campaign.environment, scenario: scenario ?? null } });
        return row;
      });
      services.calls.kick();
      return st.toPublic(call);
    },

    // ---- callback requests (fallback when nobody can take the transfer; plan section 3, use case "Customer callback")

    createCallback({ call, order, reason, dueAtMs }) {
      const stamp = st.now();
      if (callbacks.findOne((c) => c.call_id === call.id && c.reason === reason)) return null;
      return callbacks.insert({ id: newId(), business_id: call.business_id, environment: call.environment, call_id: call.id, order_id: order?.id ?? null, customer_id: call.customer_id, reason, status: 'open', due_at: new Date(dueAtMs).toISOString(), note: null, created_at: stamp, updated_at: stamp, completed_at: null, completed_by: null });
    },
    toPublicCallback(c) {
      const order = c.order_id ? orders().get(c.business_id, c.order_id) : null;
      return { id: c.id, environment: c.environment, callId: c.call_id, orderId: c.order_id, externalOrderId: order?.external_order_id ?? null, customerName: order?.customer_name ?? null, reason: c.reason, status: c.status, dueAt: c.due_at, createdAt: c.created_at, completedAt: c.completed_at, note: c.note };
    },
    /** @param {string} businessId @param {{ status?: string }} [filter] */
    listCallbacks(businessId, { status } = {}) {
      return callbacks.find((c) => c.business_id === businessId && (!status || c.status === status)).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(wf.toPublicCallback);
    },
    async completeCallback({ businessId, id, actorUser, note = null }) {
      return db.transaction(async () => {
        const row = callbacks.get(id);
        if (!row || row.business_id !== businessId) throw new AppError('NOT_FOUND', 'Callback request not found');
        if (row.status !== 'open') throw new AppError('CONFLICT', 'This callback request is already closed');
        const updated = callbacks.update(id, { status: 'done', completed_at: st.now(), completed_by: actorUser.id, note: note ? String(note).slice(0, 300) : row.note, updated_at: st.now() });
        await services.audit.record({ businessId, actor: { userId: actorUser.id }, action: 'callback.completed', targetType: 'callback_request', targetId: id, metadata: { hasNote: Boolean(note) } });
        return wf.toPublicCallback(updated);
      });
    },
    openCallbacks: (businessId) => callbacks.count((c) => c.business_id === businessId && c.status === 'open'),
  };
  void WAITING; void CALL_ACTIVE_STATES;
  return wf;
}
