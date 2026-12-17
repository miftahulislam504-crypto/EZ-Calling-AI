// Model of a two-way streaming call (plan 5.2, Phase 6 "media streaming provider proof of concept"). A normal call-control API plays a prompt and then
// collects an answer, one turn at a time. A real-time conversation needs the audio itself as a stream: frames from the customer arrive all the time,
// the platform decides when the customer has finished (endpointing), and the customer may talk over the agent (barge-in).
//
// This file is the part of that which needs no network: the turn state machine, the latency budget, and the judge that compares measurements with the budget.
// Whether a provider can carry the audio, at what latency, on Bangladesh mobile networks, is only known by running the proof of concept against that provider
// (docs/phase-6/streaming-poc.md, infrastructure/scripts/phase6/streaming-poc.mjs). Nothing here claims a provider passes.

/** Where the time of one turn may go, in milliseconds, from the moment the customer stops talking to the first sound of the answer. */
export const LATENCY_BUDGET = Object.freeze({ endpointing: 600, speechToText: 300, languageModel: 700, textToSpeech: 250, network: 250, total: 1800 });

export const STREAM_STATES = Object.freeze(['idle', 'agent_speaking', 'listening', 'customer_speaking', 'thinking', 'ended']);

/**
 * Turn taking over audio frames. Frames carry a timestamp and a voice flag (a voice activity detector decides it; here the flag is given).
 * Events returned by push(): speech_start, speech_end (the customer finished: silence lasted endpointMs), barge_in (the customer talked while the agent spoke).
 */
export function createTurnTaker({ endpointMs = 600, minSpeechMs = 250, bargeInMs = 300 } = {}) {
  let state = 'idle'; let speechStart = null; let lastVoice = null; let bargeStart = null; let agentUntil = 0;
  const api = {
    get state() { return state; },
    agentSpeaks(untilMs) { state = 'agent_speaking'; agentUntil = untilMs; bargeStart = null; },
    listen() { state = 'listening'; speechStart = null; lastVoice = null; },
    /** @param {{ at: number, voice: boolean }} frame */
    push({ at, voice }) {
      const events = [];
      if (state === 'agent_speaking') {
        if (at >= agentUntil) { state = 'listening'; } else if (voice) {
          bargeStart ??= at;
          if (at - bargeStart >= bargeInMs) { events.push({ type: 'barge_in', at }); state = 'customer_speaking'; speechStart = bargeStart; lastVoice = at; }
        } else bargeStart = null;
        if (state === 'agent_speaking') return events;
      }
      if (state === 'listening' && voice) { state = 'customer_speaking'; speechStart = at; lastVoice = at; events.push({ type: 'speech_start', at }); return events; }
      if (state === 'customer_speaking') {
        if (voice) lastVoice = at;
        else if (lastVoice !== null && at - lastVoice >= endpointMs) {
          if (lastVoice - speechStart >= minSpeechMs) { events.push({ type: 'speech_end', at, speechMs: lastVoice - speechStart, endpointMs: at - lastVoice }); state = 'thinking'; } else { state = 'listening'; speechStart = null; }
        }
      }
      return events;
    },
    done() { state = 'ended'; },
  };
  return api;
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] : null);

/**
 * Compare measured turns with the budget. Each turn: { endpointing, speechToText, languageModel, textToSpeech, network } in milliseconds.
 * @returns {{ passed: boolean, turns: number, p50: number | null, p95: number | null, stages: Record<string, { p95: number | null, budget: number, ok: boolean }>, reasons: string[] }}
 */
export function judgeStreamingPoc(turns, { budget = LATENCY_BUDGET, minTurns = 30 } = {}) {
  const totals = turns.map((t) => (t.endpointing ?? 0) + (t.speechToText ?? 0) + (t.languageModel ?? 0) + (t.textToSpeech ?? 0) + (t.network ?? 0)).sort((a, b) => a - b);
  /** @type {Record<string, { p95: number | null, budget: number, ok: boolean }>} */
  const stages = {}; const reasons = [];
  for (const key of ['endpointing', 'speechToText', 'languageModel', 'textToSpeech', 'network']) {
    const sorted = turns.map((t) => t[key] ?? 0).sort((a, b) => a - b); const p95 = pct(sorted, 0.95);
    stages[key] = { p95, budget: budget[key], ok: p95 !== null && p95 <= budget[key] };
    if (!stages[key].ok) reasons.push(`${key} p95 ${p95} ms is over its budget of ${budget[key]} ms`);
  }
  const p95 = pct(totals, 0.95);
  if (turns.length < minTurns) reasons.push(`only ${turns.length} turns were measured; at least ${minTurns} are needed`);
  if (p95 === null || p95 > budget.total) reasons.push(`turn latency p95 ${p95} ms is over the budget of ${budget.total} ms`);
  return { passed: reasons.length === 0, turns: turns.length, p50: pct(totals, 0.5), p95, stages, reasons };
}
