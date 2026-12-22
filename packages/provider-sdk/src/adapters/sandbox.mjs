// Sandbox voice provider. It simulates a telephone network and never places a real call. It talks to the platform the same way a real
// provider does: signed callbacks (ringing, answered, keypad, transfer, ended), with the platform answering each one with call-control
// instructions. The test environment always uses it; the live environment never does.
//
// Scenario (chosen by the last digit of the phone number, or by metadata.scenario on a test call):
//   1 confirm   2 agent (transfer connects)   3 cancel   4 no_answer   5 busy   6 invalid_input (twice)   7 no_input (twice)
//   8 hangup (customer hangs up after answering)   9 failed (network failure while ringing)   0 agent_unavailable (transfer fails)

import { randomBytes } from 'node:crypto';
import { assertProviderAdapter, ProviderError, ProviderTimeoutError } from '../adapter.mjs';
import { createCapabilityProfile } from '../capabilities.mjs';
import { computeSignature, verifySignature } from '../webhook-signature.mjs';

export const SANDBOX_SCENARIOS = Object.freeze(['confirm', 'agent', 'cancel', 'no_answer', 'busy', 'invalid_input', 'no_input', 'hangup', 'failed', 'agent_unavailable']);
const BY_LAST_DIGIT = Object.freeze({ 1: 'confirm', 2: 'agent', 3: 'cancel', 4: 'no_answer', 5: 'busy', 6: 'invalid_input', 7: 'no_input', 8: 'hangup', 9: 'failed', 0: 'agent_unavailable' });
export const SANDBOX_SCENARIO_HELP = Object.freeze({
  confirm: 'Answers and presses 1', agent: 'Answers, presses 2 and the transfer connects', cancel: 'Answers and presses 3', no_answer: 'Rings and nobody answers', busy: 'Line is busy',
  invalid_input: 'Answers and presses an invalid key twice', no_input: 'Answers and presses nothing twice', hangup: 'Answers and hangs up at once', failed: 'Network failure while ringing', agent_unavailable: 'Answers, presses 2 and nobody takes the transfer',
});
export const scenarioForPhone = (phone) => BY_LAST_DIGIT[String(phone).slice(-1)] ?? 'confirm';

export const SANDBOX_VOICES = Object.freeze([
  { id: 'bn-standard-female', label: 'Bangla standard (female)', language: 'bn' },
  { id: 'bn-standard-male', label: 'Bangla standard (male)', language: 'bn' },
]);

/**
 * @param {{ webhookSecrets: string[], deliver?: (request: { rawBody: string, headers: Record<string, string> }) => Promise<{ status: number, body: string }>,
 *           clock?: { nowMs(): number }, stepDelayMs?: number }} options
 */
export function createSandboxAdapter({ webhookSecrets, deliver = null, clock = { nowMs: () => Date.now() }, stepDelayMs = 0 }) {
  const calls = new Map(); // providerCallId -> call
  const byReference = new Map();
  const running = new Set();
  const pendingBehavior = [];
  let balanceMinor = null; // the simulated prepaid balance; null means the provider does not report one (a test control)
  const refusedTransferNumbers = new Map(); // number -> reason: numbers that do not take a transfer (a test control)
  let autoplay = true;
  let sequence = 0;
  const tag = randomBytes(3).toString('hex'); // two processes (two instances behind a load balancer) must never hand out the same call id

  const sign = (rawBody) => {
    const timestamp = String(Math.floor(clock.nowMs() / 1000));
    return { 'x-provider-timestamp': timestamp, 'x-provider-signature': computeSignature(webhookSecrets[0], rawBody, timestamp), 'content-type': 'application/json' };
  };
  const wait = () => new Promise((resolve) => { setTimeout(resolve, stepDelayMs); });

  async function send(call, type, extra = {}) {
    if (!deliver) return { status: 202, body: '{}' };
    sequence += 1;
    const body = { event_id: `sbx_evt_${call.id}_${sequence}`, type, call_id: call.id, client_reference: call.clientReference, occurred_at: new Date(clock.nowMs()).toISOString(), ...extra };
    const rawBody = JSON.stringify(body);
    const response = await deliver({ rawBody, headers: sign(rawBody) });
    call.log.push({ type, status: response.status });
    let instructions = [];
    try { instructions = JSON.parse(response.body || '{}').instructions ?? []; } catch { /* not JSON */ }
    return { status: response.status, instructions, raw: response.body };
  }

  // What the simulated customer says when asked to speak. Set per phone number with sandbox.scriptSpeech(); a call with no script says the default two sentences.
  const DEFAULT_SPEECH = ['আমার অর্ডারটা এখন কোথায়', 'না, আর কিছু জানার নেই, ধন্যবাদ'];
  const speechScripts = new Map();
  const toUtterance = (u) => (typeof u === 'string' ? { text: u, confidence: 0.92 } : { text: String(u.text ?? ''), confidence: u.confidence ?? 0.92 });
  const nextUtterance = (call) => {
    call.speech ??= [...(speechScripts.get(call.to) ?? DEFAULT_SPEECH)];
    const u = call.speech.shift();
    if (u === undefined || u === null || u === '') return null;
    const t = toUtterance(u);
    return { ...t, speechMs: Math.max(600, t.text.length * 70) };
  };

  const digitsFor = (scenario) => ({ confirm: '1', agent: '2', agent_unavailable: '2', cancel: '3', invalid_input: '9' })[scenario] ?? null;

  /** Play the call out: every step is a signed callback and the platform's reply drives the next step. */
  async function simulate(call) {
    const { scenario } = call;
    await wait();
    if (call.ended) return;
    await send(call, 'call.ringing');
    await wait();
    if (call.ended) return;
    if (scenario === 'no_answer') { call.state = 'no_answer'; await send(call, 'call.no_answer'); return; }
    if (scenario === 'busy') { call.state = 'busy'; await send(call, 'call.busy'); return; }
    if (scenario === 'failed') { call.state = 'failed'; await send(call, 'call.failed', { reason: 'network_error' }); return; }
    call.state = 'in_progress';
    let reply = await send(call, 'call.answered');
    if (scenario === 'hangup') { call.state = 'completed'; await send(call, 'call.ended', { reason: 'customer_hangup', duration_seconds: 3 }); return; }
    let seconds = 6;
    for (let guard = 0; guard < 12 && !call.ended; guard += 1) {
      const last = reply.instructions[reply.instructions.length - 1];
      seconds += 6;
      if (!last || last.type === 'hangup') break;
      await wait();
      if (last.type === 'listen') {
        const said = nextUtterance(call);
        reply = said ? await send(call, 'speech.collected', { transcript: said.text, confidence: said.confidence, language: 'bn-BD', speech_ms: said.speechMs }) : await send(call, 'speech.timeout');
      } else if (last.type === 'collect_dtmf') {
        const digit = digitsFor(scenario);
        reply = digit ? await send(call, 'dtmf.collected', { digits: digit }) : await send(call, 'dtmf.timeout');
      } else if (last.type === 'transfer') {
        if (last.whisper) (call.whispers ??= []).push({ to: last.to, text: last.whisper }); // Phase 8: what a warm transfer told the agent before the customer was bridged
        const refused = scenario === 'agent_unavailable' || refusedTransferNumbers.has(last.to);
        reply = refused ? await send(call, 'transfer.failed', { reason: refusedTransferNumbers.get(last.to) ?? 'no_answer' }) : await send(call, 'transfer.connected');
        if (!refused && scenario === 'agent') { seconds += 40; break; }
      } else break;
    }
    call.state = 'completed';
    if (!call.ended) await send(call, 'call.ended', { reason: 'completed', duration_seconds: seconds });
  }

  const adapter = assertProviderAdapter({
    key: 'sandbox',
    label: 'Sandbox (simulated, no real calls)',
    speechInput: 'transcript',
    agentFeatures: { warmTransfer: true, softphone: true }, // Phase 8: simulated; no audio is carried
    capabilities: createCapabilityProfile({ supportsDtmf: true, supportsTts: true, supportsAudioPlayback: true, supportsTransfer: true, supportsMediaStreaming: false, supportsRecording: false, supportsCallerIdSelection: true }),
    voices: () => SANDBOX_VOICES,

    /** @param {{ clientReference: string, to: string, from?: string, metadata?: any, accountId?: string }} input */
    async createOutboundCall({ clientReference, to, from, metadata = {} }) {
      const behavior = pendingBehavior.shift() ?? null;
      const existing = byReference.get(clientReference);
      if (existing) return { providerCallId: existing.id, status: 'queued', acceptedAt: new Date(clock.nowMs()).toISOString(), duplicate: true };
      if (behavior === 'unavailable') throw new ProviderError('The provider is temporarily unavailable', { code: 'unavailable', retryable: true });
      if (behavior === 'rejected') throw new ProviderError('The provider refused this call', { code: 'rejected', retryable: false });
      if (behavior === 'timeout_not_created') throw new ProviderTimeoutError();
      sequence += 1;
      const call = { id: `sbx_${tag}_${String(sequence).padStart(6, '0')}`, clientReference, to, from, scenario: SANDBOX_SCENARIOS.includes(metadata.scenario) ? metadata.scenario : scenarioForPhone(to), state: 'queued', ended: false, log: [], createdAt: clock.nowMs() };
      calls.set(call.id, call); byReference.set(clientReference, call);
      if (behavior === 'timeout_created') { if (autoplay) { const p = simulate(call).catch(() => {}); running.add(p); p.finally(() => running.delete(p)); } throw new ProviderTimeoutError(); }
      if (autoplay) { const p = simulate(call).catch(() => {}); running.add(p); p.finally(() => running.delete(p)); }
      return { providerCallId: call.id, status: 'queued', acceptedAt: new Date(clock.nowMs()).toISOString() };
    },

    async endCall(providerCallId) {
      const call = calls.get(providerCallId);
      if (!call || call.ended) return;
      call.ended = true; call.state = 'completed';
      await send(call, 'call.ended', { reason: 'ended_by_platform', duration_seconds: 1 });
    },

    async transferCall({ providerCallId }) { return { accepted: calls.has(providerCallId) }; },

    /** Phase 8, optional: a browser calling session for one agent. The sandbox returns a descriptor only; it carries no audio. */
    async createSoftphoneSession({ agentRef }) {
      sequence += 1;
      return { sessionId: `sbx_softphone_${String(sequence).padStart(4, '0')}`, mode: 'simulated', agentRef: String(agentRef), expiresAt: new Date(clock.nowMs() + 15 * 60_000).toISOString(), media: false };
    },

    /** Optional adapter method: the prepaid balance in minor units, or null when the provider does not report one. A live adapter implements it from the provider's balance API. */
    async getBalance() { return { balanceMinor, currency: 'BDT' }; },

    async getCallStatus({ providerCallId, clientReference }) {
      const call = providerCallId ? calls.get(providerCallId) : byReference.get(clientReference);
      if (!call) return { found: false };
      return { found: true, providerCallId: call.id, status: call.state, ended: ['completed', 'no_answer', 'busy', 'failed'].includes(call.state) };
    },

    verifyWebhook({ headers, rawBody }) {
      const signature = headers['x-provider-signature'];
      const timestamp = headers['x-provider-timestamp'];
      return webhookSecrets.some((secret) => verifySignature({ secret, body: rawBody, signature, timestamp, toleranceSeconds: 300, now: clock.nowMs() }));
    },

    normalizeWebhook({ rawBody }) {
      const p = JSON.parse(rawBody);
      return {
        eventId: String(p.event_id), type: String(p.type), providerCallId: p.call_id ?? null, clientReference: p.client_reference ?? null, occurredAt: new Date(p.occurred_at).toISOString(),
        digits: p.digits ?? null, transcript: typeof p.transcript === 'string' ? p.transcript : null, speechConfidence: Number.isFinite(p.confidence) ? p.confidence : null, speechLanguage: p.language ?? null, speechMs: Number.isFinite(p.speech_ms) ? p.speech_ms : null, reason: p.reason ?? null, durationSeconds: Number.isFinite(p.duration_seconds) ? p.duration_seconds : null, costMinor: null, raw: p,
      };
    },

    renderControl(instructions) { return { contentType: 'application/json; charset=utf-8', body: JSON.stringify({ instructions }) }; },

    // ---- test controls (not part of the adapter contract)
    sandbox: {
      /** Make the next createOutboundCall fail: unavailable | rejected | timeout_not_created | timeout_created. */
      failNext(kind) { pendingBehavior.push(kind); },
      calls: () => [...calls.values()],
      async idle() { while (running.size) await Promise.all([...running]); },
      /** Stop playing calls by themselves; the test then sends each callback with emit(). */
      setAutoplay(on) { autoplay = on; },
      /** The balance the sandbox reports. Pass null to report nothing. */
      setBalance(minor) { balanceMinor = minor; },
      /** What the customer says at each `listen`, in order, for calls to this number. An empty string or null means silence (speech.timeout). Pass null to undo. */
      scriptSpeech(number, utterances) { if (utterances === null) speechScripts.delete(number); else speechScripts.set(number, [...utterances]); },
      /** A transfer to this number fails with the given reason (no_answer or busy) instead of connecting. Pass null to undo. */
      refuseTransferTo(number, reason = 'no_answer') { if (reason === null) refusedTransferNumbers.delete(number); else refusedTransferNumbers.set(number, reason); },
      /** Deliver one callback for a call, optionally with a fixed event id (to repeat it). Returns the platform's instructions. */
      async emit(providerCallId, type, extra = {}, eventId = null) {
        const call = calls.get(providerCallId);
        if (!call) throw new Error(`unknown sandbox call ${providerCallId}`);
        if (!eventId) return send(call, type, extra);
        const body = { event_id: eventId, type, call_id: call.id, client_reference: call.clientReference, occurred_at: new Date(clock.nowMs()).toISOString(), ...extra };
        const rawBody = JSON.stringify(body);
        const response = await deliver({ rawBody, headers: sign(rawBody) });
        let instructions = []; try { instructions = JSON.parse(response.body || '{}').instructions ?? []; } catch { /* not JSON */ }
        return { status: response.status, instructions };
      },
      /** Whisper texts the platform sent with warm transfers of this call, in order. */
      whispersOf(providerCallId) { return [...(calls.get(providerCallId)?.whispers ?? [])]; },
      endSilently(providerCallId) { const call = calls.get(providerCallId); if (call) { call.ended = true; call.state = 'completed'; } },
    },
  });
  return adapter;
}
