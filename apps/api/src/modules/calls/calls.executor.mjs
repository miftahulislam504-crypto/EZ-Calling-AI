import { CALL_ACTIVE_STATES, ProviderTimeoutError, newId, normalizePhone, randomToken } from '../../common/platform.mjs';
import { numberingOf } from '../../common/spoken.mjs';
import { startOfLocalDayMs } from '../../common/time-zone.mjs';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const withTimeout = (promise, ms, makeError) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(makeError()), ms);
  timer.unref?.();
  promise.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
});

/**
 * Call execution (plan sections 7.3, 9, 20 Phase 3). A scheduler finds due jobs; a worker claims one (the claim is the lock, so two workers never
 * start the same call), runs the pre-call checks E-01 to E-10 from docs/phase-0/03, pins the prompts, records the attempt, and only then asks the
 * provider. A provider request that times out is never repeated blindly: the attempt is marked unknown and reconciled with the provider first (R-11).
 */
export function createCallExecutor(core, st, wf, proc) {
  const { db, clock, config, queue, services, metrics, logger } = core;
  const workerId = `worker-${process.pid}-${randomToken(4)}`;
  const checks = metrics.counter('call_checks_total', 'Pre-call checks that held, blocked or stopped a call', ['check', 'result']);
  const attemptsTotal = metrics.counter('call_attempts_total', 'Dial attempts submitted', ['result']);
  const activeGauge = metrics.gauge('calls_active', 'Calls currently placed at a provider');
  const nowMs = () => clock.nowMs();
  const ACTIVE = new Set(CALL_ACTIVE_STATES);

  const providerUsage = (accountId) => {
    const open = st.attempts.find((a) => a.provider_account_id === accountId && !a.ended_at && ['pending', 'accepted', 'unknown'].includes(a.submit_state));
    const since = new Date(nowMs() - MINUTE_MS).toISOString();
    return { active: open.length, startedLastMinute: st.attempts.count((a) => a.provider_account_id === accountId && a.created_at >= since) };
  };

  /** Number of attempt start times (ms) to this phone in the last 7 days, for the contact caps. Test calls do not count against customers. */
  const attemptTimes = (call) => {
    const ids = new Set(st.calls.find((c) => c.business_id === call.business_id && c.environment === call.environment && c.phone === call.phone && c.purpose !== 'test_call').map((c) => c.id));
    const since = new Date(nowMs() - 7 * DAY_MS).toISOString();
    return st.attempts.find((a) => ids.has(a.call_id) && a.submit_state !== 'rejected' && (a.started_at ?? a.created_at) >= since).map((a) => Date.parse(a.started_at ?? a.created_at));
  };

  const service = {
    workerId,

    /** Find due work. Also frees jobs whose worker stopped without finishing (the claim lease ran out). */
    async tick({ limit = 50 } = {}) {
      const stamp = st.now();
      await db.transaction(async () => {
        for (const job of st.jobs.find((j) => j.status === 'claimed' && j.locked_until && j.locked_until < stamp)) {
          const call = st.calls.get(job.call_id);
          if (call?.status === 'QUEUED') { st.move(call, 'deferred', { detail: { reason: 'claim_expired' } }); st.jobs.update(job.id, { status: 'scheduled', claimed_by: null, locked_until: null, run_at: stamp, reason: 'claim_expired', updated_at: stamp }); } else if (call?.status === 'SUBMITTING') {
            const attempt = st.currentAttempt(call.id);
            if (attempt?.submit_state === 'pending') { st.attempts.update(attempt.id, { submit_state: 'unknown', updated_at: stamp }); st.calls.update(call.id, { attempt_count: call.attempt_count + 1 }); service.queueReconcile(attempt.id, 0); }
            st.jobs.update(job.id, { status: 'done', updated_at: stamp });
          } else st.jobs.update(job.id, { status: 'done', updated_at: stamp });
        }
      });
      const rank = (job) => { const p = st.calls.get(job.call_id)?.snapshot?.priority; return p === 'high' ? 0 : p === 'low' ? 2 : 1; };
      const due = st.jobs.find((j) => j.status === 'scheduled' && j.run_at <= stamp).sort((a, b) => rank(a) - rank(b) || a.run_at.localeCompare(b.run_at)).slice(0, limit);
      for (const job of due) queue.add('calls.execute', { jobId: job.id }, { jobId: `calls.execute:${job.id}`, attempts: 1 });
      activeGauge.set({}, st.calls.count((c) => ACTIVE.has(c.status) && c.status !== 'QUEUED'));
      await service.sweepStuck();
      return due.length;
    },

    queueReconcile(attemptId, checks) {
      queue.add('calls.reconcile', { attemptId }, { delayMs: config.calls.reconcileAfterSeconds * 1000, jobId: `calls.reconcile:${attemptId}:${checks}`, attempts: 1 });
    },

    /** Run the checks, pin the prompts and record the attempt. Returns what the dial step needs, or null when the call was held, blocked or stopped. */
    async prepare(jobId) {
      return db.transaction(async () => {
        const job = st.jobs.get(jobId);
        if (!job || job.status !== 'scheduled' || job.run_at > st.now()) return null;
        let call = st.calls.get(job.call_id);
        if (!call) { st.jobs.update(job.id, { status: 'cancelled', updated_at: st.now() }); return null; }
        if (call.status !== 'SCHEDULED') { st.jobs.update(job.id, { status: 'cancelled', reason: `call_${call.status.toLowerCase()}`, updated_at: st.now() }); return null; }
        const test = call.purpose === 'test_call';
        const campaign = services.campaigns.get(call.business_id, call.campaign_id);
        const order = test ? null : services.orders.get(call.business_id, call.order_id);
        const stamp = st.now();
        const close = (jobStatus, reason) => st.jobs.update(job.id, { status: jobStatus, reason, updated_at: stamp });
        const cancel = (check, reason, finalOutcome = 'cancelled') => { checks.inc({ check, result: 'cancelled' }); st.record(call, { type: 'check', source: 'platform', detail: { check, result: 'cancelled', reason } }); wf.cancelInternal(call, { reason, finalOutcome }); close('cancelled', reason); return null; };
        const hold = (check, reason, untilMs) => {
          checks.inc({ check, result: 'held' });
          const runAt = new Date(Math.max(untilMs ?? nowMs() + 60_000, nowMs() + 1000)).toISOString();
          if (call.hold_reason !== reason) st.record(call, { type: 'check', source: 'platform', detail: { check, result: 'held', reason, until: runAt } });
          st.calls.update(call.id, { hold_reason: reason, next_attempt_at: runAt, updated_at: stamp });
          st.jobs.update(job.id, { run_at: runAt, reason, updated_at: stamp });
          return null;
        };

        const flowCall = call.purpose === 'workflow_call'; // a workflow decides about the order itself; the fixed confirmation rule below applies to the built-in campaign
        if (!test && !flowCall && (!order || order.status !== 'CONFIRMATION_PENDING')) return cancel('E-01', `order_${(order?.status ?? 'missing').toLowerCase()}`);
        if (!call.phone || !normalizePhone(call.phone).valid || (order && order.phone_status !== 'valid')) {
          checks.inc({ check: 'E-03', result: 'stopped' });
          wf.stopWithReview(call, { reason: 'invalid_number' }); close('cancelled', 'invalid_number');
          await wf.flagForReview(st.calls.get(call.id), 'invalid_number');
          return null;
        }
        const policy = services.contactPolicy.effective(call.business_id);
        if (!test) {
          const customer = call.customer_id ? services.customers.get(call.business_id, call.customer_id) : null;
          if (!customer || !services.customers.hasConsent(call.business_id, customer.id, call.snapshot.consentPurpose ?? 'transactional', { explicitOnly: policy.requireExplicitConsent })) return cancel('E-04', 'no_consent', 'blocked');
          if (services.customers.findSuppression(call.business_id, call.phone, { essential: Boolean(campaign?.essential) })) return cancel('E-05', 'suppressed', 'blocked');
        }
        if (call.attempt_count >= call.max_attempts) { st.move(call, 'stopped', { patch: { final_outcome: 'unreached', completed_at: stamp }, detail: { reason: 'attempt_limit' } }); close('cancelled', 'attempt_limit'); return null; }

        const business = services.businesses.get(call.business_id);
        const customerRow = call.customer_id ? services.customers.get(call.business_id, call.customer_id) : null;
        const active = st.calls.count((c) => c.business_id === call.business_id && c.environment === call.environment && c.id !== call.id && ACTIVE.has(c.status));
        const verdict = services.contactPolicy.evaluate({
          businessId: call.business_id, timeZone: business.timezone, nowMs: nowMs(), customer: customerRow, attemptTimesMs: attemptTimes(call), activeCalls: active,
          spentTodayMinor: services.usage.spentSince(call.business_id, call.environment, startOfLocalDayMs(nowMs(), business.timezone)), campaignPaused: !test && campaign?.status !== 'active',
        });
        if (!verdict.ok) return hold(verdict.check, verdict.reason, verdict.untilMs);

        const picked = services.providers.select({ businessId: call.business_id, environment: call.environment, preferredId: call.snapshot.workflow?.providerAccountId ?? campaign?.provider_account_id ?? null, requires: ['supportsDtmf'], usage: providerUsage, seed: call.id, purpose: call.snapshot.consentPurpose ?? 'transactional' });
        if (!picked.ok) return hold('provider', picked.reason, picked.untilMs ?? nowMs() + config.calls.providerOutageRetrySeconds * 1000);
        // Phase 7: the plan, the subscription and the caller ID approval of the workspace (live calls only; a private deployment has no gates)
        const planGate = await services.billing.checkCall({ businessId: call.business_id, environment: call.environment, callerId: campaign?.caller_id || picked.account?.caller_id || null, activeCalls: active, callCreatedAt: call.created_at, nowMs: nowMs() });
        if (!planGate.ok) return planGate.action === 'cancel' ? cancel('plan', planGate.reason, 'blocked') : hold('plan', planGate.reason, planGate.untilMs);

        // All checks passed: claim the call, pin the prompts and the order data (rule R-06), record the attempt.
        close('claimed', 'dialing');
        st.jobs.update(job.id, { claimed_by: workerId, claimed_at: stamp, locked_until: new Date(nowMs() + config.calls.claimLeaseSeconds * 1000).toISOString() });
        call = st.move(call, 'claimed', { detail: { worker: workerId } }).call;
        st.record(call, { type: 'check', source: 'platform', detail: { result: 'passed', checks: ['E-01', 'E-02', 'E-03', 'E-04', 'E-05', 'E-06', 'E-07', 'E-08', 'E-09', 'E-10'], skipped: test ? ['E-01', 'E-04', 'E-05'] : [] } });
        const pinOrder = order ?? (call.snapshot.sampleOrder ? { ...call.snapshot.sampleOrder } : null);
        const wfo = call.snapshot.workflow ?? null; // a workflow call carries its own spoken values and node settings, frozen when the call was created
        const language = services.languages.forCall(call); // Phase 8 part 4: the customer's language when the workspace enabled it (and, live, signed it off), else its fallback
        const pinnedBase = wfo
          ? services.voiceStudio.pinFree({ businessId: call.business_id, language, variables: wfo.variablesBy?.[numberingOf(language)] ?? wfo.variables, businessName: business.name, spokenName: wfo.spokenName || campaign?.spoken_name, greeting: wfo.greeting || campaign?.greeting })
          : services.voiceStudio.pin({ businessId: call.business_id, language, order: pinOrder, businessName: business.name, spokenName: campaign?.spoken_name, greeting: campaign?.greeting });
        // A running script experiment may swap one prompt of the fixed script for its other version. The draw is stable per call, so every retry hears the same wording. It never throws.
        const pinned = services.insights ? services.insights.experiments.apply({ call, pinned: pinnedBase }) : pinnedBase;
        const snapshot = {
          ...call.snapshot, pinnedAt: stamp, flow: pinned.flow, language: pinned.language, prompts: pinned.prompts, variables: pinned.variables, hasOrderNumber: pinned.hasOrderNumber, pronunciations: pinned.pronunciations,
          transferNumber: wfo?.transferNumber || campaign?.transfer_number || null, callerId: wfo?.callerId || campaign?.caller_id || picked.account.caller_id || null, voice: campaign?.voice?.id ?? null, playTestNotice: Boolean(campaign?.settings?.playTestNotice),
          order: pinOrder ? { externalId: pinOrder.external_order_id, items: pinOrder.items, totalMinor: Number(pinOrder.total_minor), currency: pinOrder.currency } : null,
        };
        const attemptNo = st.attemptsOf(call.id).length + 1;
        const attemptId = newId();
        const attempt = st.attempts.insert({
          id: attemptId, business_id: call.business_id, call_id: call.id, attempt_no: attemptNo, job_id: job.id, provider_account_id: picked.account.id, provider_call_id: null, client_reference: attemptId, submit_state: 'pending', step: 'dialing', ivr_state: { repeats: 0 },
          provider_outcome: null, customer_response: null, transfer_result: null, provider_status: null, started_at: null, answered_at: null, ended_at: null, duration_seconds: null, cost_minor: null, cost_source: null, error: null, reconcile_checks: 0, created_at: stamp, updated_at: stamp,
        });
        call = st.move(call, 'submitting', { attemptId, detail: { attemptNo, providerAccountId: picked.account.id } }).call;
        call = st.calls.update(call.id, { snapshot, hold_reason: null, last_attempt_at: stamp, updated_at: stamp });
        checks.inc({ check: 'all', result: 'passed' });
        return { job, call, attempt, account: picked.account, adapter: picked.adapter, scenario: call.snapshot.scenario ?? null };
      });
    },

    /** Claim and dial one job. Safe to run twice for the same job: the second run finds nothing to claim. */
    async execute(jobId) {
      const prepared = await service.prepare(jobId);
      if (!prepared) return { dialed: false };
      const { call, attempt, account, adapter } = prepared;
      let outcome;
      try {
        const result = await withTimeout(adapter.createOutboundCall({
          clientReference: attempt.client_reference, to: call.phone, from: call.snapshot.callerId ?? account.caller_id ?? undefined, accountId: account.id, metadata: { callId: call.id, purpose: call.purpose, scenario: call.snapshot.scenario ?? undefined },
        }), config.calls.providerTimeoutMs, () => new ProviderTimeoutError());
        outcome = { kind: 'accepted', result };
      } catch (error) {
        outcome = { kind: error?.name === 'ProviderError' ? (error.retryable ? 'unavailable' : 'rejected') : 'unknown', error };
      }
      await service.applyDialOutcome({ prepared, outcome });
      services.outbox.kick();
      return { dialed: true, outcome: outcome.kind };
    },

    async applyDialOutcome({ prepared, outcome }) {
      const { job, attempt, account } = prepared;
      if (outcome.kind === 'accepted') await services.providers.recordSuccess(account.id); else await services.providers.recordFailure(account.id, outcome.error, { counts: outcome.kind !== 'rejected' });
      attemptsTotal.inc({ result: outcome.kind });
      await db.transaction(async () => {
        const stamp = st.now();
        let call = st.calls.get(prepared.call.id);
        const fresh = st.attempts.get(attempt.id);
        st.jobs.update(job.id, { status: 'done', reason: outcome.kind, updated_at: stamp });
        if (outcome.kind === 'accepted') {
          st.attempts.update(attempt.id, { submit_state: 'accepted', started_at: fresh.started_at ?? stamp, provider_call_id: fresh.provider_call_id ?? outcome.result.providerCallId, updated_at: stamp });
          call = st.calls.update(call.id, { attempt_count: call.attempt_count + 1, updated_at: stamp });
          if (call.status === 'SUBMITTING') call = st.move(call, 'provider_accepted', { attemptId: attempt.id, detail: { providerCallId: outcome.result.providerCallId } }).call;
          if (call.status === 'CANCELLED') queue.add('calls.end', { attemptId: attempt.id }, { jobId: `calls.end:${attempt.id}`, attempts: 3, backoff: { type: 'fixed', delayMs: 2000 } });
          st.emit('call.started', call, call.order_id ? services.orders.get(call.business_id, call.order_id) : null, { attempt: fresh.attempt_no });
        } else if (outcome.kind === 'unavailable') {
          st.attempts.update(attempt.id, { submit_state: 'rejected', error: String(outcome.error.message).slice(0, 300), updated_at: stamp });
          if (call.status === 'SUBMITTING') { call = st.move(call, 'provider_unavailable', { attemptId: attempt.id, detail: { reason: outcome.error.code }, patch: { hold_reason: 'provider_unavailable' } }).call; st.scheduleJob(call, nowMs() + config.calls.providerOutageRetrySeconds * 1000, 'provider_unavailable'); }
        } else if (outcome.kind === 'rejected') {
          st.attempts.update(attempt.id, { submit_state: 'rejected', error: String(outcome.error.message).slice(0, 300), updated_at: stamp });
          if (call.status === 'SUBMITTING') {
            call = st.move(call, 'provider_rejected', { attemptId: attempt.id, detail: { reason: outcome.error.code }, patch: { provider_outcome: 'rejected', final_outcome: 'needs_review', review_reason: 'provider_rejected_call', completed_at: stamp } }).call;
            st.emit('call.failed', call, call.order_id ? services.orders.get(call.business_id, call.order_id) : null, { attempt: fresh.attempt_no, provider_outcome: 'rejected', will_retry: false });
            await wf.flagForReview(call, 'provider_rejected_call');
          }
        } else {
          // Unknown: the provider may or may not have created the call. Never dial again blindly; ask the provider first (R-11).
          st.attempts.update(attempt.id, { submit_state: 'unknown', error: 'The provider did not answer the request in time', updated_at: stamp });
          call = st.calls.update(call.id, { attempt_count: call.attempt_count + 1, updated_at: stamp });
          st.record(call, { type: 'note', source: 'platform', attemptId: attempt.id, detail: { note: 'provider_timeout_reconciling' } });
          service.queueReconcile(attempt.id, 0);
        }
      });
    },

    /** Ask the provider what happened to an attempt whose request timed out. */
    async reconcile(attemptId) {
      const attempt = st.attempts.get(attemptId);
      if (!attempt || attempt.submit_state !== 'unknown') return { done: true };
      const account = services.providers.getById(attempt.provider_account_id);
      let status = null; let failed = false;
      try { status = await withTimeout(services.providers.adapterFor(account).getCallStatus({ clientReference: attempt.client_reference, providerCallId: attempt.provider_call_id ?? undefined }), config.calls.providerTimeoutMs, () => new Error('status request timed out')); } catch { failed = true; }
      const checksDone = attempt.reconcile_checks + 1;
      const final = checksDone >= config.calls.reconcileMaxChecks;
      await db.transaction(async () => {
        const stamp = st.now();
        let call = st.calls.get(attempt.call_id);
        const current = st.attempts.get(attemptId);
        if (current.submit_state !== 'unknown') return;
        if (!failed && status?.found) {
          st.attempts.update(attemptId, { submit_state: 'accepted', provider_call_id: current.provider_call_id ?? status.providerCallId, started_at: current.started_at ?? stamp, error: null, reconcile_checks: checksDone, updated_at: stamp });
          if (call.status === 'SUBMITTING') call = st.move(call, 'provider_accepted', { attemptId, source: 'platform', detail: { reconciled: true } }).call;
          st.record(call, { type: 'note', source: 'platform', attemptId, detail: { note: 'reconciled_call_exists' } });
          st.emit('call.started', call, call.order_id ? services.orders.get(call.business_id, call.order_id) : null, { attempt: current.attempt_no });
        } else if (!failed && !status?.found && final) {
          // Confirmed absent after repeated checks: no call was created, so the attempt is released and another try can be scheduled.
          st.attempts.update(attemptId, { submit_state: 'rejected', error: 'No call was created (confirmed with the provider)', reconcile_checks: checksDone, updated_at: stamp });
          call = st.calls.update(call.id, { attempt_count: Math.max(call.attempt_count - 1, 0), updated_at: stamp });
          if (call.status === 'SUBMITTING') { call = st.move(call, 'provider_unavailable', { attemptId, detail: { reconciled: true, created: false }, patch: { hold_reason: 'provider_unavailable' } }).call; st.scheduleJob(call, nowMs() + config.calls.providerOutageRetrySeconds * 1000, 'reconciled_not_created'); }
        } else if (final) {
          // The provider could not be asked, or never settled. A person decides; the call is not retried automatically.
          st.attempts.update(attemptId, { reconcile_checks: checksDone, error: 'The provider state could not be confirmed', updated_at: stamp });
          if (call.status === 'SUBMITTING') {
            call = st.move(call, 'provider_failed', { attemptId, detail: { reason: 'unknown_provider_state' }, patch: { final_outcome: 'needs_review', review_reason: 'unknown_provider_state', completed_at: stamp } }).call;
          }
          return 'review';
        } else {
          st.attempts.update(attemptId, { reconcile_checks: checksDone, updated_at: stamp });
          service.queueReconcile(attemptId, checksDone);
        }
      }).then(async (flag) => { if (flag === 'review') await db.transaction(async () => wf.flagForReview(st.calls.get(attempt.call_id), 'unknown_provider_state')); });
      services.outbox.kick();
      return { done: !(status === null && !final) };
    },

    async endAttempt(attemptId) {
      const attempt = st.attempts.get(attemptId);
      if (!attempt?.provider_call_id || attempt.ended_at) return;
      const account = services.providers.getById(attempt.provider_account_id);
      await services.providers.adapterFor(account).endCall(attempt.provider_call_id);
    },

    /** Reconciliation job: calls that sit in an active state with no news from the provider are checked and, when over, closed. */
    async sweepStuck() {
      const cutoff = new Date(nowMs() - config.calls.stuckAfterMinutes * MINUTE_MS).toISOString();
      const stuck = st.calls.find((c) => ['RINGING', 'ANSWERED', 'IN_PROGRESS', 'TRANSFER_PENDING', 'SUBMITTING'].includes(c.status) && c.updated_at < cutoff);
      for (const call of stuck) {
        const attempt = st.currentAttempt(call.id);
        if (!attempt) continue;
        if (attempt.submit_state === 'unknown') { service.queueReconcile(attempt.id, attempt.reconcile_checks); continue; }
        let over = true;
        if (attempt.provider_call_id) {
          try { const s = await services.providers.adapterFor(services.providers.getById(attempt.provider_account_id)).getCallStatus({ providerCallId: attempt.provider_call_id }); over = !s.found || s.ended === true; } catch { over = false; }
        }
        if (over) await proc.closeStuck(call.id, attempt.id);
      }
    },
  };
  return service;
}
