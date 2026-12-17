import { CONDITION_FIELDS, NODE_TYPES, WORKFLOW_LIMITS } from './catalog.mjs';
import { collectFields, describeRule } from './conditions.mjs';
import { advance, initialState } from './interpreter.mjs';
import { SAMPLE_VARIABLES, renderText } from './text.mjs';

const DEFAULT_START = Date.parse('2026-01-05T09:00:00.000Z');
const SYSTEM_LINES = Object.freeze({ invalid_input: '(system) That key is not valid. Please try again.', no_input: '(system) We did not receive a key. Please try again.', goodbye: '(system) Thank you. Goodbye.', transfer_failed: '(system) We could not connect you. We will call you back.' });

/** Sensible defaults for every condition field so a scenario only has to state what it wants to change. */
export function sampleValues(overrides = {}) {
  const base = {
    'order.status': 'CONFIRMATION_PENDING', 'order.total': 1200, 'order.item_count': 2, 'order.item_names': ['Product A'], 'order.age_minutes': 60, 'customer.language': 'bn',
    'customer.consent_transactional': true, 'customer.consent_promotional': false, 'customer.suppressed': false, 'customer.order_count': 1, 'customer.segment': [],
    'contact.in_window': true, 'business.is_open': true, 'time.hour': 11, 'time.weekday': 2, 'previous_call.outcome': null, 'run.call_attempts': 1, 'run.retries': 0,
    'run.last_key': null, 'agents.available_count': 2, 'event.amount': 500, 'event.status': 'open',
  };
  return { ...base, ...overrides };
}

/**
 * Run a workflow on a virtual clock. Nothing is dialled, saved or sent.
 * scenario: { values?: {...field values}, calls?: [{ result, keys, transfer }], messages?, orders? }
 * choose({ kind, label, options }) lets the path explorer take over every decision.
 * @param {{ definition: any, scenario?: any, nowMs?: number, choose?: any, variables?: any, maxEvents?: number }} input
 */
export async function simulate({ definition, scenario = {}, nowMs = DEFAULT_START, choose = null, variables = SAMPLE_VARIABLES, maxEvents = 300 }) {
  const values = sampleValues(scenario.values);
  const transcript = [];
  const choices = [];
  const visited = new Set();
  const callScripts = (scenario.calls ?? []).map((c) => ({ ...c }));
  let clock = nowMs; let callNo = 0; let trace = [];
  const say = (kind, text) => transcript.push({ atMs: clock, afterMs: clock - nowMs, kind, text });
  const pick = (kind, label, options, scripted) => {
    const option = choose ? choose({ kind, label, options }) : (options.includes(scripted) ? scripted : options[0]);
    choices.push({ kind, label, picked: option });
    return option;
  };

  const effects = {
    resolve: async (fields) => Object.fromEntries(fields.map((f) => [f, values[f] ?? null])),
    decide: choose ? async ({ node, options }) => pick('condition', `${node.label || 'Condition'}: ${describeRule(node.config.rule)}`, options) : null,
    computeWait: async (config, now) => {
      if (config.mode === 'delay') return now + (config.minutes ?? 0) * 60_000;
      if (config.mode === 'until_time') { const [h, m] = config.time.split(':').map(Number); const d = new Date(now); d.setUTCHours(h, m, 0, 0); return d.getTime() <= now ? d.getTime() + 86_400_000 : d.getTime(); }
      return now + Math.max(0, config.offsetMinutes ?? 60) * 60_000 + 60_000;
    },
    placeCall: async (node) => {
      callNo += 1; say('call', `Dialling the customer (call ${callNo}).`);
      return { status: 'placed' };
    },
    sendMessage: async (node) => {
      const handle = pick('message', `${node.label || 'Message'}: delivery`, ['sent', 'failed', 'blocked'], scenario.messages);
      say('message', `${String(node.config.channel).toUpperCase()} message ${handle}.`); return { handle, detail: { channel: node.config.channel } };
    },
    updateOrder: async (node) => {
      const handle = pick('order', `${node.label || 'Order update'}: allowed`, ['done', 'failed'], scenario.orders);
      say('action', `Order action ${node.config.action}: ${handle === 'done' ? 'recorded' : 'not allowed from the current state'}.`); return { handle, detail: { action: node.config.action } };
    },
    perform: async (node) => { say('action', `${NODE_TYPES[node.type].label}${node.config.outcome ? `: ${node.config.outcome}` : node.config.title ? `: ${renderText(node.config.title, variables).text}` : ''}.`); return { detail: null }; },
  };

  const renderPlan = (plan) => {
    for (const item of plan) {
      if (item.type === 'say') say('hear', item.system ? SYSTEM_LINES[item.system] : renderText(item.text, variables).text);
      else if (item.type === 'collect') say('hear', `${renderText(item.prompt, variables).text}  [keys: ${item.keys.join(' ')}]`);
      else if (item.type === 'converse') say('hear', `The AI assistant introduces itself as an automated assistant of ${variables.business_name ?? 'the business'} and answers questions (${item.goal === 'faq_only' ? 'approved policies only' : 'order, delivery, payment and policies'}).`);
      else if (item.type === 'transfer') say('action', 'Connecting the customer to an agent.');
      else if (item.type === 'hangup') say('action', 'The call ends.');
    }
  };

  let state = initialState(); let input = null; let events = 0; let last = null;
  while (events++ < maxEvents) {
    last = await advance({ definition, state, input, effects, nowMs: clock });
    state = last.state; trace = trace.concat(last.trace.map((t) => ({ ...t, afterMs: clock - nowMs }))); last.trace.forEach((t) => visited.add(t.nodeId)); renderPlan(last.plan);
    if (last.status === 'completed' || last.status === 'failed') break;
    if (last.status === 'waiting') { clock = Math.max(clock, last.waitUntilMs); say('wait', `Waited until ${new Date(clock).toISOString().slice(0, 16).replace('T', ' ')} UTC (${Math.round((clock - nowMs) / 60_000)} minutes from the start).`); input = { type: 'timer' }; continue; }
    const wait = state.waiting;
    if (last.status === 'calling') {
      const script = callScripts[Math.min(callNo - 1, callScripts.length - 1)] ?? {};
      const result = pick('call', `Call ${callNo}: result`, ['answered', 'no_answer', 'busy', 'failed', 'blocked'], script.result ?? 'answered');
      if (result === 'answered') { say('call', 'The customer answers.'); input = { type: 'call_answered' }; } else { say('call', `The call ends: ${result.replace('_', ' ')}.`); input = { type: 'call_ended', result }; }
      continue;
    }
    if (wait?.kind === 'dtmf') {
      const node = definition.nodes.find((n) => n.id === wait.nodeId);
      const script = callScripts[Math.min(callNo - 1, callScripts.length - 1)] ?? {};
      script.__i = script.__i ?? 0; const scripted = (script.keys ?? [])[script.__i++];
      const digits = node.config.keys.map((k) => k.digit);
      const option = pick('key', `${node.label || 'Keypad input'}: customer response`, [...digits, 'timeout', 'hangup'], scripted ?? digits[0]);
      if (option === 'hangup') { say('press', 'The customer hangs up.'); input = { type: 'call_ended', result: 'dropped' }; }
      else if (option === 'timeout') { say('press', 'The customer presses nothing.'); input = { type: 'dtmf_timeout' }; }
      else { say('press', `The customer presses ${option}.`); input = { type: 'dtmf', digits: option }; }
      continue;
    }
    if (wait?.kind === 'ai') {
      const node = definition.nodes.find((n) => n.id === wait.nodeId);
      const script = callScripts[Math.min(callNo - 1, callScripts.length - 1)] ?? {};
      const option = pick('ai', `${node.label || 'AI conversation'}: how it ends`, ['completed', 'handoff', 'no_response', 'unavailable', 'hangup'], script.ai ?? 'completed');
      if (option === 'hangup') { say('press', 'The customer hangs up during the AI conversation.'); input = { type: 'call_ended', result: 'dropped' }; }
      else { say('press', { completed: 'The assistant answers and the customer is finished.', handoff: 'The assistant hands the customer to a person.', no_response: 'The customer says nothing.', unavailable: 'The AI assistant cannot start.' }[option]); input = { type: 'ai_result', result: option, turns: 3 }; }
      continue;
    }
    if (wait?.kind === 'transfer') {
      const node = definition.nodes.find((n) => n.id === wait.nodeId);
      const script = callScripts[Math.min(callNo - 1, callScripts.length - 1)] ?? {};
      const option = pick('transfer', `${node.label || 'Agent transfer'}: result`, ['connected', 'failed'], script.transfer ?? 'connected');
      say('action', option === 'connected' ? 'An agent picks up.' : 'No agent could take the call.'); input = { type: option === 'connected' ? 'transfer_connected' : 'transfer_failed' }; continue;
    }
    if (wait?.kind === 'call_end') { input = { type: 'call_ended', result: 'completed' }; continue; }
    break;
  }
  const ok = last?.status === 'completed';
  if (!last || events > maxEvents) return { ok: false, status: 'failed', error: 'event_limit', outcome: null, trace, transcript, choices, visited: [...visited], durationMs: clock - nowMs, steps: state.stepCount };
  return { ok, status: last.status, error: last.error ?? null, outcome: state.outcome, trace, transcript, choices, visited: [...visited], durationMs: clock - nowMs, steps: state.stepCount, callsPlaced: callNo };
}

/**
 * Walk every decision the workflow can meet: each condition both ways, each call result, each key, each transfer result, each message result.
 * Returns the paths found. Publishing needs every explored path to end cleanly.
 */
export async function explore({ definition, maxPaths = WORKFLOW_LIMITS.maxPaths }) {
  const stack = [[]]; const paths = []; const visited = new Set(); const outcomes = {}; const failures = [];
  let truncated = false;
  while (stack.length) {
    if (paths.length >= maxPaths) { truncated = true; break; }
    const script = stack.pop(); const taken = []; let pos = 0;
    const choose = ({ options }) => { const i = pos < script.length ? script[pos] : 0; taken.push({ n: options.length, i }); pos += 1; return options[Math.min(i, options.length - 1)]; };
    const run = await simulate({ definition, choose });
    run.visited.forEach((id) => visited.add(id));
    const summary = { ok: run.ok, outcome: run.outcome, status: run.status, error: run.error, steps: run.steps, durationMs: run.durationMs, choices: run.choices.map((c) => `${c.label} = ${c.picked}`) };
    paths.push(summary);
    if (run.ok) outcomes[run.outcome] = (outcomes[run.outcome] ?? 0) + 1; else failures.push(summary);
    for (let d = taken.length - 1; d >= script.length; d -= 1) for (let alt = taken[d].n - 1; alt >= 1; alt -= 1) stack.push([...taken.slice(0, d).map((t) => t.i), alt]);
  }
  const total = definition.nodes.length;
  return {
    paths: paths.length, truncated, failures: failures.slice(0, 10), failureCount: failures.length, outcomes, coverage: { visited: visited.size, total, ratio: total ? visited.size / total : 0 },
    unvisited: definition.nodes.filter((n) => !visited.has(n.id)).map((n) => n.id), longestSteps: Math.max(0, ...paths.map((p) => p.steps)), longestMs: Math.max(0, ...paths.map((p) => p.durationMs)),
    sample: paths.slice(0, 8),
  };
}
