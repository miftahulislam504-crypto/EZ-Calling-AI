import { createHash } from 'node:crypto';
import {
  NODE_TYPES, CALL_PRIORITIES, NODE_ID_PATTERN, OUTCOME_PATTERN, ORDER_STATUS_VALUES, SCHEDULE_MODES, TRIGGER_TYPES, WORKFLOW_LIMITS, WORKFLOW_SCHEMA_VERSION, handlesOf, EVENT_FIELD_PATTERN,
} from './catalog.mjs';
import { validateRule } from './conditions.mjs';
import { checkTemplateText } from './text.mjs';

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const SPEAKING_BOXES = ['voice_prompt', 'dtmf_input', 'end_call', 'agent_transfer'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const KEY_DIGIT = /^[0-9*#]$/;

/** A blank definition containing only the trigger. */
export function emptyDefinition(trigger = { trigger: 'api_event', eventType: 'order.created' }) {
  return { schemaVersion: WORKFLOW_SCHEMA_VERSION, settings: {}, nodes: [{ id: 'start', type: 'trigger', label: 'Start', config: trigger, position: { x: 40, y: 40 } }], edges: [] };
}

/** Canonical JSON with sorted keys; positions and labels are left out so moving a box never forces a new test run. */
export function semanticHash(definition) {
  const clean = {
    v: definition.schemaVersion, s: definition.settings ?? {},
    n: [...(definition.nodes ?? [])].sort((a, b) => (a.id < b.id ? -1 : 1)).map((n) => ({ id: n.id, type: n.type, config: n.config ?? {} })),
    e: [...(definition.edges ?? [])].map((e) => `${e.from}|${e.handle}|${e.to}`).sort(),
  };
  const canon = (v) => (Array.isArray(v) ? v.map(canon) : isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  return createHash('sha256').update(JSON.stringify(canon(clean))).digest('hex');
}

const issue = (level, code, message, extra = {}) => ({ level, code, message, ...extra });

/** @param {any} issues @param {any} node @param {string} key @param {any} text @param {{ required?: boolean, max?: number, label?: string }} [options] */
function checkText(issues, node, key, text, { required = false, max = WORKFLOW_LIMITS.maxTextLength, label = key } = {}) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) { if (required) issues.push(issue('error', 'text_required', `${label} is required`, { nodeId: node.id, path: key })); return; }
  if (value.length > max) issues.push(issue('error', 'text_too_long', `${label} is longer than ${max} characters`, { nodeId: node.id, path: key }));
  for (const problem of checkTemplateText(value)) issues.push(issue('error', 'text_variable', `${label} ${problem}`, { nodeId: node.id, path: key }));
}

function checkNodeConfig(node, issues, ctx) {
  const c = node.config ?? {};
  const at = (code, message, path) => issues.push(issue('error', code, message, { nodeId: node.id, path }));
  // Phase 8 part 4: a box that speaks may carry wording for other languages beside its Bangla wording, as { en: '...', syl: '...' }.
  if (c.translations !== undefined && c.translations !== null) {
    if (!SPEAKING_BOXES.includes(node.type)) at('translations_unused', 'Only boxes that speak can have translations', 'translations');
    else if (!isObject(c.translations)) at('translations_shape', 'Translations must be a list of languages with their wording', 'translations');
    else for (const [code, text] of Object.entries(c.translations)) {
      if (!/^[a-z]{2,3}$/.test(code) || code === 'bn' || (ctx.languages && !ctx.languages.includes(code))) at('translations_language', `${code} is not a language you can add wording for. Bangla is the box's own wording`, `translations.${code}`);
      else if (typeof text !== 'string') at('translations_text', `The ${code} wording must be text`, `translations.${code}`);
      else checkText(issues, node, `translations.${code}`, text, { label: `The ${code} wording` });
    }
  }
  switch (node.type) {
    case 'trigger': {
      const t = TRIGGER_TYPES[c.trigger];
      if (!t) return at('trigger_type', 'Choose how the workflow starts', 'trigger');
      if (!t.available) issues.push(issue('error', 'trigger_unavailable', `${t.label} is not available yet`, { nodeId: node.id, path: 'trigger' }));
      if (c.trigger === 'api_event' || c.trigger === 'payment_due') {
        const eventType = c.trigger === 'payment_due' ? 'payment.due' : c.eventType;
        if (c.trigger === 'api_event' && !eventType) at('event_type', 'Choose the event that starts the workflow', 'eventType');
        else if (ctx.eventTypes && !ctx.eventTypes.includes(eventType)) at('event_type', `${eventType} is not an event your system can send`, 'eventType');
        if (c.filter !== undefined && c.filter !== null) for (const e of validateRule(c.filter, { path: 'filter' })) at('trigger_filter', `Start filter ${e.message}`, e.path);
      }
      if (c.trigger === 'inbound_webhook') {
        if (!/^[A-Za-z0-9._:/-]{1,64}$/.test(String(c.eventName ?? ''))) at('event_name', 'Choose the event name the connector gives this request', 'eventName');
        if (c.connectorId !== undefined && c.connectorId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(c.connectorId))) at('connector', 'Choose a connector from the list', 'connectorId');
        if (c.filter !== undefined && c.filter !== null) for (const e of validateRule(c.filter, { path: 'filter' })) at('trigger_filter', `Start filter ${e.message}`, e.path);
      }
      if (c.trigger === 'payment_due' && (!Number.isInteger(c.offsetMinutes ?? 0) || Math.abs(c.offsetMinutes ?? 0) > WORKFLOW_LIMITS.maxWaitDays * 1440)) at('offset', 'The offset must be a whole number of minutes within 90 days', 'offsetMinutes');
      if (c.trigger === 'order_status') {
        if (!ORDER_STATUS_VALUES.includes(c.to)) at('order_status', 'Choose the order state that starts the workflow', 'to');
        if (c.from && !ORDER_STATUS_VALUES.includes(c.from)) at('order_status', 'The previous state is not a known order state', 'from');
      }
      if (c.trigger === 'schedule') {
        if (!SCHEDULE_MODES.includes(c.mode)) at('schedule', 'Choose once, daily or weekly', 'mode');
        else if (c.mode === 'once' && !LOCAL_DATETIME.test(String(c.at ?? ''))) at('schedule', 'Choose the date and time (business time zone)', 'at');
        else if (c.mode !== 'once' && !TIME.test(String(c.time ?? ''))) at('schedule', 'Choose the time of day (HH:MM)', 'time');
        if (c.mode === 'weekly' && !(Array.isArray(c.days) && c.days.length > 0 && c.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))) at('schedule', 'Choose at least one day of the week', 'days');
        const a = c.audience;
        if (!isObject(a) || !['segment', 'orders'].includes(a.kind)) at('audience', 'Choose who the schedule runs for', 'audience');
        else if (a.kind === 'segment' && !a.segmentId) at('audience', 'Choose a customer segment', 'audience');
        else if (a.kind === 'orders' && !(Array.isArray(a.statuses) && a.statuses.length > 0 && a.statuses.every((s) => ORDER_STATUS_VALUES.includes(s)))) at('audience', 'Choose at least one order state', 'audience');
      }
      return;
    }
    case 'condition': for (const e of validateRule(c.rule, { path: 'rule' })) at('condition', `Condition ${e.message}`, e.path); return;
    case 'wait': {
      if (c.mode === 'delay') { if (!Number.isInteger(c.minutes) || c.minutes < 0 || c.minutes > WORKFLOW_LIMITS.maxWaitDays * 1440) at('wait', 'The delay must be from 0 minutes to 90 days', 'minutes'); }
      else if (c.mode === 'until_time') { if (!TIME.test(String(c.time ?? ''))) at('wait', 'Choose a time of day (HH:MM)', 'time'); }
      else if (c.mode === 'until_field') {
        if (!EVENT_FIELD_PATTERN.test(String(c.field ?? ''))) at('wait', 'Name an event field such as event.due_at', 'field');
        if (!Number.isInteger(c.offsetMinutes ?? 0) || Math.abs(c.offsetMinutes ?? 0) > WORKFLOW_LIMITS.maxWaitDays * 1440) at('wait', 'The offset must be within 90 days', 'offsetMinutes');
      } else at('wait', 'Choose how long to wait', 'mode');
      return;
    }
    case 'place_call':
      if (c.greeting && String(c.greeting).length > 60) at('text_too_long', 'The greeting is longer than 60 characters', 'greeting');
      if (c.spokenName && String(c.spokenName).length > 80) at('text_too_long', 'The spoken name is longer than 80 characters', 'spokenName');
      return;
    case 'voice_prompt': return checkText(issues, node, 'text', c.text, { required: true, label: 'The prompt' });
    case 'dtmf_input': {
      checkText(issues, node, 'prompt', c.prompt, { required: true, label: 'The question' });
      const keys = Array.isArray(c.keys) ? c.keys : [];
      if (keys.length < 1 || keys.length > WORKFLOW_LIMITS.maxKeys) at('keys', `Offer from 1 to ${WORKFLOW_LIMITS.maxKeys} keys`, 'keys');
      const seen = new Set();
      for (const k of keys) {
        if (!isObject(k) || !KEY_DIGIT.test(String(k.digit ?? ''))) at('keys', 'Each key must be a digit, star or hash', 'keys');
        else if (seen.has(k.digit)) at('keys', `Key ${k.digit} appears twice`, 'keys');
        else seen.add(k.digit);
        if (isObject(k) && k.label && String(k.label).length > 40) at('keys', 'A key label is longer than 40 characters', 'keys');
      }
      if (!Number.isInteger(c.maxRepeats ?? 1) || (c.maxRepeats ?? 1) < 0 || (c.maxRepeats ?? 1) > 2) at('repeats', 'Repeat the question 0 to 2 times', 'maxRepeats');
      if (!Number.isInteger(c.timeoutSeconds ?? 8) || (c.timeoutSeconds ?? 8) < 3 || (c.timeoutSeconds ?? 8) > 20) at('timeout', 'Wait 3 to 20 seconds for a key', 'timeoutSeconds');
      return;
    }
    case 'ai_conversation': {
      if (!['order_support', 'faq_only'].includes(c.goal ?? 'order_support')) at('goal', 'Choose what the assistant may help with', 'goal');
      if (!Number.isInteger(c.maxTurns ?? 8) || (c.maxTurns ?? 8) < 2 || (c.maxTurns ?? 8) > 20) at('turns', 'Allow 2 to 20 customer turns', 'maxTurns');
      if (!Number.isInteger(c.maxSeconds ?? 180) || (c.maxSeconds ?? 180) < 30 || (c.maxSeconds ?? 180) > 600) at('seconds', 'Allow 30 to 600 seconds of conversation', 'maxSeconds');
      return;
    }
    case 'agent_transfer': checkText(issues, node, 'announce', c.announce, { label: 'The announcement' }); if (c.transferNumber && !/^\+?[0-9]{6,15}$/.test(String(c.transferNumber))) at('number', 'The customer care number must be digits, optionally starting with +', 'transferNumber'); return;
    case 'end_call': return checkText(issues, node, 'goodbye', c.goodbye, { label: 'The goodbye message' });
    case 'retry':
      if (!ctx.nodeById.get(c.target) || ctx.nodeById.get(c.target).type !== 'place_call') at('retry_target', 'Choose the Place voice call node to try again', 'target');
      if (!Number.isInteger(c.maxRetries) || c.maxRetries < 1 || c.maxRetries > WORKFLOW_LIMITS.maxRetries) at('retry', `Retry from 1 to ${WORKFLOW_LIMITS.maxRetries} times`, 'maxRetries');
      for (const key of ['gapMinutes', 'busyGapMinutes']) if (c[key] !== undefined && (!Number.isInteger(c[key]) || c[key] < 1 || c[key] > 1440)) at('retry', 'Gaps must be 1 to 1440 minutes', key);
      return;
    case 'send_message':
      if (!['sms', 'whatsapp'].includes(c.channel)) at('channel', 'Choose SMS or WhatsApp', 'channel');
      if (!c.templateId) at('template', 'Choose an approved message template', 'templateId');
      return;
    case 'update_order': if (!['start_confirmation', 'confirm', 'request_cancellation'].includes(c.action)) at('order_action', 'Choose what to do with the order', 'action'); return;
    case 'update_external': {
      if (!OUTCOME_PATTERN.test(String(c.outcome ?? ''))) at('outcome', 'The outcome label must be lowercase letters, digits and underscores', 'outcome');
      const pairs = isObject(c.fields) ? Object.entries(c.fields) : [];
      if (c.fields !== undefined && !isObject(c.fields)) at('fields', 'Extra fields must be name and value pairs', 'fields');
      if (pairs.length > 10) at('fields', 'At most 10 extra fields', 'fields');
      for (const [k, v] of pairs) { if (!/^[a-z][a-z0-9_]{0,29}$/.test(k)) at('fields', `Field name ${k} must be lowercase letters, digits and underscores`, 'fields'); checkText(issues, node, 'fields', String(v), { max: 200, label: `Field ${k}` }); }
      return;
    }
    case 'create_ticket':
      checkText(issues, node, 'title', c.title, { required: true, max: 120, label: 'The title' });
      checkText(issues, node, 'description', c.description, { max: 1000, label: 'The details' });
      if (c.priority && !['low', 'normal', 'high', 'urgent'].includes(c.priority)) at('priority', 'Priority must be low, normal, high or urgent', 'priority');
      return;
    case 'update_customer': if (c.action !== 'opt_out') at('customer_action', 'Choose what to do with the customer', 'action'); return;
    case 'schedule_callback': if (!Number.isInteger(c.dueMinutes) || c.dueMinutes < 5 || c.dueMinutes > 10_080) at('callback', 'Call back in 5 minutes to 7 days', 'dueMinutes'); return;
    case 'notify_staff':
      checkText(issues, node, 'title', c.title, { required: true, max: 120, label: 'The title' });
      checkText(issues, node, 'body', c.body, { max: 500, label: 'The message' });
      if (c.severity && !['info', 'warning', 'critical'].includes(c.severity)) at('severity', 'Importance must be info, warning or critical', 'severity');
      if (!Array.isArray(c.roles) || c.roles.length < 1 || !c.roles.every((r) => ctx.roles.includes(r))) at('roles', 'Choose who sees the notice', 'roles');
      return;
    case 'end': if (!OUTCOME_PATTERN.test(String(c.outcome ?? ''))) at('outcome', 'The outcome must be lowercase letters, digits and underscores (up to 40)', 'outcome'); return;
    default:
  }
}

const DEFAULT_ROLES = ['business_owner', 'business_admin', 'campaign_manager', 'developer', 'supervisor', 'agent', 'analyst'];

/**
 * Validate a definition. Errors block publishing; warnings are shown but allowed.
 * @param {any} definition
 * @param {{ eventTypes?: readonly string[], roles?: readonly string[], languages?: readonly string[] }} [options]
 */
export function validateDefinition(definition, options = {}) {
  const issues = [];
  const ctx = { eventTypes: options.eventTypes ?? null, roles: options.roles ?? DEFAULT_ROLES, languages: options.languages ?? null, nodeById: new Map() };
  const stop = () => ({ ok: false, issues, scopes: {}, stats: { nodes: 0, edges: 0 } });
  if (!isObject(definition)) { issues.push(issue('error', 'shape', 'The workflow is not an object')); return stop(); }
  if (definition.schemaVersion !== WORKFLOW_SCHEMA_VERSION) issues.push(issue('error', 'schema_version', `Only schema version ${WORKFLOW_SCHEMA_VERSION} is supported`));
  const nodes = Array.isArray(definition.nodes) ? definition.nodes : null;
  const edges = Array.isArray(definition.edges) ? definition.edges : null;
  if (!nodes || !edges) { issues.push(issue('error', 'shape', 'A workflow needs a list of nodes and a list of edges')); return stop(); }
  if (nodes.length > WORKFLOW_LIMITS.maxNodes) issues.push(issue('error', 'too_many_nodes', `A workflow can have at most ${WORKFLOW_LIMITS.maxNodes} nodes`));
  if (edges.length > WORKFLOW_LIMITS.maxEdges) issues.push(issue('error', 'too_many_edges', `A workflow can have at most ${WORKFLOW_LIMITS.maxEdges} connections`));
  if (JSON.stringify(definition).length > WORKFLOW_LIMITS.maxDefinitionBytes) issues.push(issue('error', 'too_large', 'The workflow is too large'));
  if (issues.some((i) => i.level === 'error' && ['too_many_nodes', 'too_many_edges', 'too_large'].includes(i.code))) return stop();
  if (definition.settings?.callPriority !== undefined && !CALL_PRIORITIES.includes(definition.settings.callPriority)) issues.push(issue('error', 'call_priority', `The call priority must be one of: ${CALL_PRIORITIES.join(', ')}`));
  if (definition.settings?.maxSteps !== undefined && (!Number.isInteger(definition.settings.maxSteps) || definition.settings.maxSteps < 5 || definition.settings.maxSteps > WORKFLOW_LIMITS.maxSteps)) issues.push(issue('error', 'max_steps', `The step limit must be between 5 and ${WORKFLOW_LIMITS.maxSteps}`));

  for (const node of nodes) {
    if (!isObject(node) || !NODE_ID_PATTERN.test(String(node.id ?? ''))) { issues.push(issue('error', 'node_id', 'Every box needs an id of lowercase letters, digits and underscores', { nodeId: node?.id })); continue; }
    if (ctx.nodeById.has(node.id)) { issues.push(issue('error', 'node_duplicate', `Two boxes share the id ${node.id}`, { nodeId: node.id })); continue; }
    ctx.nodeById.set(node.id, node);
    const spec = NODE_TYPES[node.type];
    if (!spec) { issues.push(issue('error', 'node_type', `${node.type} is not a known box type`, { nodeId: node.id })); continue; }
    if (!spec.available) issues.push(issue('error', 'node_unavailable', `${spec.label} is not available yet. ${spec.note ?? ''}`.trim(), { nodeId: node.id }));
    if (node.label !== undefined && (typeof node.label !== 'string' || node.label.length > WORKFLOW_LIMITS.maxLabelLength)) issues.push(issue('error', 'node_label', `A label can have up to ${WORKFLOW_LIMITS.maxLabelLength} characters`, { nodeId: node.id }));
    if (node.config !== undefined && !isObject(node.config)) issues.push(issue('error', 'node_config', 'The settings of a box must be an object', { nodeId: node.id }));
  }
  const valid = nodes.filter((n) => isObject(n) && ctx.nodeById.get(n.id) === n && NODE_TYPES[n.type]);
  for (const node of valid) if (isObject(node.config ?? {})) checkNodeConfig(node, issues, ctx);

  const triggers = valid.filter((n) => n.type === 'trigger');
  if (triggers.length !== 1) issues.push(issue('error', 'trigger_count', triggers.length === 0 ? 'The workflow needs a Trigger box' : 'The workflow can have only one Trigger box'));
  if (!valid.some((n) => n.type === 'end')) issues.push(issue('error', 'no_end', 'The workflow needs at least one End workflow box'));

  const out = new Map(); // nodeId -> Map(handle -> to)
  for (const e of edges) {
    if (!isObject(e) || !ctx.nodeById.has(e.from) || !ctx.nodeById.has(e.to)) { issues.push(issue('error', 'edge_endpoint', 'A connection points at a box that does not exist')); continue; }
    const from = ctx.nodeById.get(e.from); const to = ctx.nodeById.get(e.to);
    if (e.from === e.to) { issues.push(issue('error', 'edge_self', 'A box cannot connect to itself', { nodeId: e.from })); continue; }
    if (to.type === 'trigger') { issues.push(issue('error', 'edge_into_trigger', 'Nothing can lead back into the Trigger', { nodeId: e.to })); continue; }
    const handle = handlesOf(from).find((h) => h.id === e.handle);
    if (!handle) { issues.push(issue('error', 'edge_handle', `${NODE_TYPES[from.type]?.label ?? from.type} has no exit called ${e.handle}`, { nodeId: e.from })); continue; }
    const map = out.get(e.from) ?? new Map();
    if (map.has(e.handle)) { issues.push(issue('error', 'edge_duplicate', `The exit ${e.handle} of ${e.from} is connected twice`, { nodeId: e.from })); continue; }
    map.set(e.handle, e.to); out.set(e.from, map);
  }

  // required exits
  const scopes = {};
  const scopeOf = (id) => scopes[id];
  const trigger = triggers[0];
  const queue = [];
  if (trigger) { scopes[trigger.id] = 'outer'; queue.push(trigger.id); }
  const scopeConflicts = new Set();
  while (queue.length) {
    const id = queue.shift(); const node = ctx.nodeById.get(id);
    for (const h of handlesOf(node, scopeOf(id))) {
      const to = out.get(id)?.get(h.id);
      if (!to) continue;
      const target = ctx.nodeById.get(to); const spec = NODE_TYPES[target.type];
      const wanted = h.leadsTo === 'call' ? 'call' : 'outer';
      const targetScope = spec.scope === 'both' ? wanted : spec.scope;
      if (targetScope !== wanted) { if (!scopeConflicts.has(`${id}>${to}`)) { scopeConflicts.add(`${id}>${to}`); issues.push(issue('error', 'edge_scope', wanted === 'call' ? `${spec.label} cannot run inside a call` : `${spec.label} can only run inside a call, after the customer answers`, { nodeId: to })); } continue; }
      if (scopes[to] && scopes[to] !== targetScope) { issues.push(issue('error', 'scope_mixed', `${spec.label} is reached both inside and outside a call`, { nodeId: to })); continue; }
      if (!scopes[to]) { scopes[to] = targetScope; queue.push(to); }
    }
  }
  for (const node of valid) {
    if (node.type !== 'trigger' && !scopes[node.id]) issues.push(issue('error', 'unreachable', `${node.label || NODE_TYPES[node.type].label} is not connected to the Trigger`, { nodeId: node.id }));
    for (const h of handlesOf(node, scopes[node.id] ?? 'outer')) if (h.required && !out.get(node.id)?.has(h.id)) issues.push(issue('error', 'exit_missing', `${node.label || NODE_TYPES[node.type].label}: connect the exit "${h.label}"`, { nodeId: node.id, handle: h.id }));
  }

  // cycles: explicit connections must be acyclic (loops exist only through Retry)
  const color = new Map();
  const cyc = (id) => {
    color.set(id, 1);
    for (const to of out.get(id)?.values() ?? []) {
      if (color.get(to) === 1) return true;
      if (!color.get(to) && cyc(to)) return true;
    }
    color.set(id, 2); return false;
  };
  if (trigger && cyc(trigger.id)) issues.push(issue('error', 'cycle', 'The connections form a loop. Use a Retry box to repeat a call instead'));

  // ancestry for retry targets and order updates
  const reach = (from) => { const seen = new Set(); const stack = [from]; while (stack.length) { const id = stack.pop(); for (const to of out.get(id)?.values() ?? []) if (!seen.has(to)) { seen.add(to); stack.push(to); } } return seen; };
  for (const node of valid.filter((n) => n.type === 'retry')) {
    const target = node.config?.target;
    if (ctx.nodeById.get(target)?.type === 'place_call' && !reach(target).has(node.id)) issues.push(issue('error', 'retry_target', 'The Retry box must come after the call it repeats', { nodeId: node.id, path: 'target' }));
  }
  const dtmfNodes = valid.filter((n) => n.type === 'dtmf_input');
  for (const node of valid.filter((n) => (n.type === 'update_order' && ['confirm', 'request_cancellation'].includes(n.config?.action)) || n.type === 'update_customer')) {
    if (!dtmfNodes.some((d) => reach(d.id).has(node.id))) issues.push(issue('error', 'needs_key', 'Recording a confirmation, a cancellation request or an opt-out needs a Keypad input box earlier in the flow, because only the customer can decide that', { nodeId: node.id }));
  }
  // compliance (plan 15.2): every call must say who is calling before anything else
  for (const node of valid.filter((n) => n.type === 'place_call')) {
    let id = out.get(node.id)?.get('answered'); let hops = 0; let first = null; let firstNode = null;
    while (id && hops++ < 10) { const n = ctx.nodeById.get(id); if (n.type === 'voice_prompt') { first = n.config?.text; firstNode = n; break; } if (n.type === 'dtmf_input') { first = n.config?.prompt; firstNode = n; break; } if (n.type === 'ai_conversation') { first = '{business_name}'; break; } if (n.type === 'condition') { id = out.get(id)?.get('true'); continue; } break; }
    if (first !== null && !String(first).includes('{business_name}')) issues.push(issue('error', 'call_identity', 'The first thing the customer hears must name the business. Add {business_name} to the opening prompt', { nodeId: node.id }));
    for (const [code, text] of Object.entries(firstNode?.config?.translations ?? {})) if (typeof text === 'string' && text.trim() && !text.includes('{business_name}')) issues.push(issue('error', 'call_identity', `The ${code} opening wording must name the business too. Add {business_name} to it`, { nodeId: firstNode.id, path: `translations.${code}` }));
  }
  // Phase 6: the keypad menu stays the sure way through. When the assistant cannot start, the call follows "AI not available", or the hand-off path if that is not connected.
  for (const node of valid.filter((n) => n.type === 'ai_conversation')) {
    if (!out.get(node.id)?.get('unavailable')) issues.push(issue('warning', 'ai_fallback', 'If the AI assistant cannot start, the call follows the hand-off path. Connect "AI not available" to a Keypad input box to keep a sure way through', { nodeId: node.id }));
  }
  const hasCall = valid.some((n) => n.type === 'place_call');
  for (const node of valid.filter((n) => n.type === 'schedule_callback')) {
    if (!hasCall && trigger?.config?.trigger !== 'api_event') issues.push(issue('warning', 'callback_ticket', 'Without a call earlier in the flow, the callback is recorded as a support ticket', { nodeId: node.id }));
  }
  if (hasCall && trigger?.config?.trigger === 'order_status' && !valid.some((n) => n.type === 'end')) issues.push(issue('warning', 'no_end', 'Add an End box'));

  const errors = issues.filter((i) => i.level === 'error');
  return { ok: errors.length === 0, issues, scopes, stats: { nodes: valid.length, edges: edges.length, errors: errors.length, warnings: issues.length - errors.length } };
}

/** The outward-facing exit target of a handle, or null when the exit is left open (an implicit end applies). */
export const edgeTarget = (definition, from, handle) => definition.edges.find((e) => e.from === from && e.handle === handle)?.to ?? null;
