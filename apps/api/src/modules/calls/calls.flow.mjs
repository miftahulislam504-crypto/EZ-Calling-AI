import { FIXED_IVR, languageKit } from '../../common/platform.mjs';

const OUTCOME_OF = { 'call.no_answer': 'no_answer', 'call.busy': 'busy', 'call.failed': 'failed', 'call.rejected': 'failed', 'call.invalid_number': 'failed' };

/** Spoken by the platform itself when a workflow has no wording for the moment (wrong key, silence, goodbye, no agent). Bangla, like every prompt. */
export const SYSTEM_LINES = Object.freeze({
  invalid_input: 'দুঃখিত, আপনার দেওয়া উত্তরটি বোঝা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।',
  no_input: 'আমরা কোনো উত্তর পাইনি। অনুগ্রহ করে আবার চেষ্টা করুন।',
  goodbye: 'ধন্যবাদ। ভালো থাকবেন।',
  transfer_failed: 'দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলতে পারছেন না। আমরা শীঘ্রই আপনাকে কল করব।',
});

/**
 * Provider callbacks of calls started by a workflow (purpose workflow_call). The call keeps the same state machine, usage ledger and transfer
 * routing as the built-in confirmation call. What changes is who decides what to say next: the workflow engine, through `services.workflows`.
 * The engine never talks to a provider; this file turns its plan (say, collect a key, transfer, hang up) into provider instructions.
 */
export function createWorkflowCallFlow(core, st, helpers) {
  const { services } = core;

  /** Turn an engine plan into provider instructions. Returns { error } when a line cannot be spoken. */
  function instructionsFrom(call, account, plan, route = null) {
    const snap = call.snapshot;
    const out = [];
    const lang = snap.language ?? 'bn';
    const speak = (item) => {
      if (!account.capabilities.supportsTts) return { error: 'The provider cannot speak text' };
      // Phase 8 part 4: wording in the call's language when the box (or the platform) has it. Otherwise the Bangla wording is spoken, and the line says it is Bangla, so a provider never reads Bangla with another voice.
      const line = item.system ? languageKit.systemLine(lang, item.system) : languageKit.translationFor(item.translations, lang);
      return services.voiceStudio.sayInstruction(snap, line ?? (item.system ? SYSTEM_LINES[item.system] : item.text), { voice: snap.voice, ...(line ? {} : { language: 'bn' }) });
    };
    for (const item of plan) {
      if (item.type === 'say') { const r = speak(item); if (r.error) return r; out.push(...r.instructions); }
      else if (item.type === 'collect') {
        const r = speak({ text: item.prompt, translations: item.translations }); if (r.error) return r;
        out.push({ type: 'collect_dtmf', digits: 1, validDigits: item.keys.join(''), timeoutSeconds: item.timeoutSeconds ?? FIXED_IVR.menuTimeoutSeconds, prompt: r.instructions });
      } else if (item.type === 'listen') out.push({ type: 'listen', timeoutSeconds: item.timeoutSeconds, maxSeconds: item.maxSeconds, language: 'bn-BD' });
      else if (item.type === 'transfer') {
        const whisper = services.contactCenter?.whisperFor({ call, account, route }) ?? null; // Phase 8: warm transfer, where the provider can do it
        out.push({ type: 'transfer', to: route?.phone ?? item.number ?? snap.transferNumber, timeoutSeconds: route?.timeoutSeconds ?? FIXED_IVR.transferTimeoutSeconds, callerId: snap.callerId ?? undefined, ...(whisper ? { warm: true, whisper } : {}) });
      }
      else if (item.type === 'hangup') out.push({ type: 'hangup' });
    }
    return { instructions: out };
  }

  const engine = (call, input) => services.workflows.onCallEvent({ callId: call.id, input });

  async function handle({ call: initial, attempt, account, event }) {
    let call = initial;
    const stamp = st.now();
    const type = event.type;
    const snap = call.snapshot;

    /** Ask the engine what happens next and turn the answer into instructions. A transfer step finds its target first (agents, fallback number, customer care number). */
    /**
     * Phase 6: the engine reached an AI conversation box. Ask the assistant to start; when it cannot (switched off, over budget, provider cannot listen)
     * the engine is told so and follows its "AI not available" exit, so a call never depends on the assistant being there.
     */
    async function withAi(step, prefix = []) {
      let plan = [...prefix, ...step.plan];
      for (let i = 0; i < 3; i += 1) {
        const idx = plan.findIndex((p) => p.type === 'converse');
        if (idx < 0) break;
        const began = services.languages.supportsAi(snap.language ?? 'bn') ? await services.aiAgent.begin({ call, attempt, account, item: plan[idx] }) : { ok: false }; // the assistant speaks Bangla only: other languages take the keypad menu
        if (began.ok) { plan.splice(idx, 1, ...began.plan); break; }
        step = await engine(call, { type: 'ai_result', result: 'unavailable', turns: 0 });
        plan = [...plan.slice(0, idx), ...step.plan];
      }
      return { ...step, plan };
    }

    async function respond(input, detail, prefix = []) {
      let step = await withAi(await engine(call, input), prefix);
      let route = null;
      if (step.plan.some((p) => p.type === 'transfer')) {
        call = st.move(call, 'transfer_requested', { source: 'customer', attemptId: attempt.id, detail: { response: 'agent' }, patch: { customer_response: 'agent', provider_outcome: 'answered' } }).call;
        st.attempts.update(attempt.id, { customer_response: 'agent', step: 'transfer', updated_at: stamp });
        route = account.capabilities.supportsTransfer === true ? services.agents.nextTarget({ call, attemptId: attempt.id, campaign: { transfer_number: snap.transferNumber } }) : null;
        // Phase 8: no agent can take it now but one could soon: the customer waits in the queue, with an announcement and a callback key
        const held = route?.kind === 'agent' ? null : services.contactCenter?.queueBegin({ call, attempt, account }) ?? null;
        if (held) return { applied: true, detail: { ...detail, engine: step.status, queue: 'waiting' }, instructions: held.instructions };
        if (!route) { // nobody can take it: the usual fallback (a callback request) and the workflow's own "nobody could take it" exit
          call = await helpers.transferFailed(call, attempt, 'no_transfer_number');
          step = await withAi(await engine(call, { type: 'transfer_failed' }));
        }
      }
      const built = instructionsFrom(call, account, step.plan, route);
      if (built.error) return abandon(built.error);
      if (route && call.status === 'TRANSFER_PENDING') services.agents.offer({ call, attempt, target: route });
      return { applied: true, detail: { ...detail, engine: step.status }, instructions: built.instructions };
    }

    /** A line could not be produced: hang up, close the attempt and let the workflow follow its failure exit. A person is told through the review queue. */
    async function abandon(why) {
      call = await helpers.conclude(call, attempt, { providerOutcome: 'failed', durationSeconds: 0 });
      await engine(call, { type: 'call_ended', result: 'failed' });
      await core.services.deadLetters?.record?.({ businessId: call.business_id, source: 'call', referenceId: call.id, eventType: 'call.review', reason: `Call needs review: ${why}`, payload: { callId: call.id, reason: why }, attempts: 1 });
      return { applied: true, detail: { note: 'audio_unavailable', why }, instructions: [{ type: 'hangup' }] };
    }

    if (type === 'call.ringing') {
      if (call.status !== 'SUBMITTING') return { applied: false, detail: { note: 'already_past' }, instructions: [] };
      call = st.move(call, 'call_ringing', { source: 'provider', attemptId: attempt.id }).call;
      st.attempts.update(attempt.id, { provider_status: 'ringing', started_at: attempt.started_at ?? stamp, updated_at: stamp });
      return { applied: true, detail: {}, instructions: [] };
    }

    if (type === 'call.answered') {
      if (['SUBMITTING', 'RINGING'].includes(call.status)) {
        call = st.move(call, 'call_answered', { source: 'provider', attemptId: attempt.id, patch: { provider_outcome: 'answered' } }).call;
        st.attempts.update(attempt.id, { answered_at: stamp, provider_status: 'answered', updated_at: stamp });
        const step = await withAi(await engine(call, { type: 'call_answered' }));
        call = st.move(call, 'ivr_started', { source: 'platform', attemptId: attempt.id }).call;
        st.attempts.update(attempt.id, { step: 'menu', updated_at: stamp });
        const built = instructionsFrom(call, account, step.plan);
        if (built.error) return abandon(built.error);
        return { applied: true, detail: { step: 'workflow' }, instructions: built.instructions };
      }
      if (call.status === 'CANCELLED' || st.isTerminal(call)) return { applied: false, detail: { note: 'call_already_final' }, instructions: [{ type: 'hangup' }] };
      return { applied: false, detail: { note: 'already_answered' }, instructions: [] };
    }

    if (OUTCOME_OF[type]) {
      if (!['SUBMITTING', 'RINGING'].includes(call.status)) return { applied: false, detail: { note: 'not_ringing' }, instructions: [] };
      call = await helpers.conclude(call, attempt, { providerOutcome: type === 'call.no_answer' ? 'no_answer' : type === 'call.busy' ? 'busy' : type === 'call.rejected' ? 'rejected' : type === 'call.invalid_number' ? 'invalid_number' : 'failed', durationSeconds: 0, costMinor: event.costMinor ?? null });
      await engine(call, { type: 'call_ended', result: OUTCOME_OF[type] });
      return { applied: true, detail: { outcome: OUTCOME_OF[type], status: call.status }, instructions: [] };
    }

    // Phase 8: a customer waiting in the queue pressed the callback key, or the announce interval passed in silence
    if ((type === 'dtmf.collected' || type === 'dtmf.timeout') && call.status === 'TRANSFER_PENDING') {
      const turn = services.contactCenter?.queueTurn({ call, attempt, account, event }) ?? { handled: false };
      if (!turn.handled) return { applied: false, detail: { note: 'no_transfer_pending' }, instructions: [] };
      if (turn.action === 'wait') return { applied: true, detail: { queue: 'waiting' }, instructions: turn.instructions };
      if (turn.action === 'transfer') {
        const again = instructionsFrom(call, account, [{ type: 'transfer' }], turn.target);
        services.agents.offer({ call, attempt, target: turn.target });
        st.record(call, { type: 'note', source: 'platform', attemptId: attempt.id, detail: { note: 'queue_to_target', targetKind: turn.target.kind } });
        return { applied: true, detail: { queue: 'to_target', targetKind: turn.target.kind }, instructions: again.instructions };
      }
      call = await helpers.transferFailed(call, attempt, turn.action === 'callback' ? 'queue_callback' : 'queue_timeout');
      const failed = await withAi(await engine(call, { type: 'transfer_failed' }));
      const built = instructionsFrom(call, account, failed.plan);
      return { applied: true, detail: { queue: turn.action }, instructions: built.instructions ?? [{ type: 'hangup' }] };
    }

    if (type === 'dtmf.collected' || type === 'dtmf.timeout') {
      if (call.status !== 'IN_PROGRESS') return { applied: false, detail: { note: 'not_in_menu' }, instructions: [] };
      const digits = type === 'dtmf.collected' ? String(event.digits ?? '') : null;
      if (digits) { st.attempts.update(attempt.id, { customer_response: `key_${digits.charAt(0)}`, updated_at: stamp }); st.calls.update(call.id, { customer_response: `key_${digits.charAt(0)}`, updated_at: stamp }); }
      return respond(digits ? { type: 'dtmf', digits } : { type: 'dtmf_timeout' }, { response: digits ?? 'timeout' });
    }

    // Phase 6: what the customer said to the AI assistant, as text. Silence arrives as speech.timeout.
    if (type === 'speech.collected' || type === 'speech.timeout') {
      if (call.status !== 'IN_PROGRESS') return { applied: false, detail: { note: 'not_in_conversation' }, instructions: [] };
      const turn = await services.aiAgent.onSpeech({ call, attempt, event });
      if (!turn.handled) return { applied: false, detail: { note: turn.note ?? 'no_conversation' }, instructions: [] };
      if (!turn.done) {
        const built = instructionsFrom(call, account, turn.plan);
        if (built.error) return abandon(built.error);
        return { applied: true, detail: { response: 'speech', ai: 'continue' }, instructions: built.instructions };
      }
      if (turn.done.endCall) { // the customer asked to hear no more calls: say goodbye, hang up, and let the workflow follow its "customer ended the call" path
        const built = instructionsFrom(call, account, [...turn.plan, { type: 'hangup' }]);
        await engine(call, { type: 'call_ended', result: 'completed' });
        return { applied: true, detail: { response: 'speech', ai: turn.done.result, reason: turn.done.reason }, instructions: built.instructions ?? [{ type: 'hangup' }] };
      }
      return respond({ type: 'ai_result', result: turn.done.result, turns: turn.done.turns }, { response: 'speech', ai: turn.done.result, reason: turn.done.reason }, turn.plan);
    }

    if (type === 'transfer.connected') {
      if (call.status !== 'TRANSFER_PENDING') return { applied: false, detail: { note: 'no_transfer_pending' }, instructions: [] };
      call = st.move(call, 'transfer_connected', { source: 'provider', attemptId: attempt.id, patch: { final_outcome: 'agent_transferred', completed_at: stamp } }).call;
      st.attempts.update(attempt.id, { transfer_result: 'connected', updated_at: stamp });
      services.agents.onTransferConnected({ call, attempt });
      services.aiAgent.onTransferResult({ call, connected: true });
      st.emit('agent.requested', call, helpers.orderOf(call), { attempt: attempt.attempt_no, transfer_result: 'transferred' });
      await engine(call, { type: 'transfer_connected' });
      return { applied: true, detail: {}, instructions: [] };
    }

    if (type === 'transfer.failed') {
      if (call.status !== 'TRANSFER_PENDING') return { applied: false, detail: { note: 'no_transfer_pending' }, instructions: [] };
      services.agents.onTransferFailed({ call, attempt, reason: event.reason ?? 'failed' });
      const next = account.capabilities.supportsTransfer === true ? services.agents.nextTarget({ call, attemptId: attempt.id, campaign: { transfer_number: snap.transferNumber } }) : null;
      if (next) {
        const again = instructionsFrom(call, account, [{ type: 'transfer' }], next);
        services.agents.offer({ call, attempt, target: next });
        st.record(call, { type: 'note', source: 'platform', attemptId: attempt.id, detail: { note: 'transfer_next_target', position: next.position, targetKind: next.kind } });
        return { applied: true, detail: { transfer: 'next_target', position: next.position }, instructions: again.instructions };
      }
      call = await helpers.transferFailed(call, attempt, event.reason ?? 'failed');
      services.aiAgent.onTransferResult({ call, connected: false });
      const step = await withAi(await engine(call, { type: 'transfer_failed' }));
      const built = instructionsFrom(call, account, step.plan);
      return { applied: true, detail: { transfer: 'failed' }, instructions: built.instructions ?? [{ type: 'hangup' }] };
    }

    if (type === 'call.ended') {
      if (attempt.ended_at) { if (!attempt.duration_seconds && event.durationSeconds) st.attempts.update(attempt.id, { duration_seconds: event.durationSeconds, updated_at: stamp }); return { applied: false, detail: { note: 'already_ended' }, instructions: [] }; }
      const seconds = event.durationSeconds ?? 0;
      await services.aiAgent.onCallEnded({ call, attempt }); // a conversation still open when the call ends is closed as abandoned
      if (call.status === 'TRANSFER_PENDING') call = await helpers.transferFailed(call, attempt, 'customer_hangup');
      const answered = Boolean(attempt.answered_at) || ['ANSWERED', 'IN_PROGRESS'].includes(call.status) || st.isTerminal(call);
      if (!answered) {
        call = await helpers.conclude(call, attempt, { providerOutcome: 'failed', durationSeconds: seconds, costMinor: event.costMinor ?? null });
        await engine(call, { type: 'call_ended', result: 'failed' });
        return { applied: true, detail: { status: call.status }, instructions: [] };
      }
      if (!st.isTerminal(call)) {
        const hungUpEarly = ['IN_PROGRESS', 'ANSWERED'].includes(call.status) && attempt.step === 'menu';
        call = st.move(call, 'response_recorded', { source: 'platform', attemptId: attempt.id, detail: { ended: true }, patch: { provider_outcome: 'answered', final_outcome: hungUpEarly ? (call.customer_response ? 'answered' : 'no_response') : 'answered', completed_at: stamp } }).call;
      } else if (call.final_outcome === 'agent_transferred') services.agents.onCallEnded({ call, attempt });
      const ended = helpers.endAttempt(call, attempt, { providerOutcome: 'answered', durationSeconds: seconds, costMinor: event.costMinor ?? null });
      st.emit('call.completed', call, helpers.orderOf(call), { attempt: ended.attempt_no, provider_outcome: 'answered', customer_response: ended.customer_response, duration_seconds: ended.duration_seconds, will_retry: false });
      await engine(call, { type: 'call_ended', result: 'completed' });
      return { applied: true, detail: { final: call.status }, instructions: [] };
    }

    return { applied: false, detail: { note: 'unsupported_event' }, instructions: [] };
  }

  return { handle, instructionsFrom };
}
