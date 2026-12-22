import { KIT_LIMITS, isValidSourcePath, isValidTargetPath } from './path.mjs';
import { TRANSFORM_NAMES } from './mapping.mjs';
import { TEMPLATE_ROOTS, placeholdersOf } from './template.mjs';

// Checks a connector's rules before they are saved. Errors stop a save; warnings are shown beside the rule.

const RULE_ID = /^[a-z][a-z0-9_-]{0,39}$/;
const EVENT_NAME = /^[A-Za-z0-9._:/-]{1,64}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;

/** Fields the platform needs before it will accept an event of this type (the strict schemas of plan 11.4). */
export const REQUIRED_TARGETS = Object.freeze({
  'order.created': ['order_id', 'customer.name', 'customer.phone', 'items', 'total_amount'],
  'order.updated': ['order_id'], 'order.processing': ['order_id'], 'order.cancelled': ['order_id'], 'order.cancellation_requested': ['order_id'],
  'shipment.shipped': ['order_id'], 'shipment.out_for_delivery': ['order_id'], 'order.delivered': ['order_id'],
});

const issue = (severity, path, message) => ({ severity, path, message });

function checkCondition(when, path, out, { allowHeader = true } = {}) {
  if (when === undefined) return;
  if (!when || typeof when !== 'object' || Array.isArray(when)) { out.push(issue('error', path, 'must be an object')); return; }
  const source = when.source ?? 'body';
  if (!['body', ...(allowHeader ? ['header'] : [])].includes(source)) out.push(issue('error', `${path}.source`, allowHeader ? 'must be header or body' : 'must be body'));
  if (source === 'header' ? !HEADER_NAME.test(String(when.key ?? '')) : !isValidSourcePath(String(when.key ?? ''))) out.push(issue('error', `${path}.key`, source === 'header' ? 'must be a header name' : 'must be a field path such as event.type'));
  const tests = ['equals', 'in', 'contains', 'exists'].filter((k) => when[k] !== undefined);
  if (tests.length !== 1) out.push(issue('error', path, 'use exactly one of equals, in, contains or exists'));
  if (when.in !== undefined && (!Array.isArray(when.in) || when.in.length === 0 || when.in.length > 20)) out.push(issue('error', `${path}.in`, 'must list 1 to 20 values'));
}

function checkFields(fields, path, out, { nested = false } = {}) {
  if (!Array.isArray(fields) || fields.length === 0) { out.push(issue('error', path, 'add at least one field')); return; }
  if (fields.length > KIT_LIMITS.maxFieldsPerRule) out.push(issue('error', path, `a rule can fill at most ${KIT_LIMITS.maxFieldsPerRule} fields`));
  const seen = new Set();
  fields.forEach((f, i) => {
    const at = `${path}[${i}]`;
    if (!f || typeof f !== 'object' || Array.isArray(f)) { out.push(issue('error', at, 'must be an object')); return; }
    if (!isValidTargetPath(String(f.to ?? ''))) out.push(issue('error', `${at}.to`, 'must be a field name such as order_id or customer.phone (letters, digits, dots)'));
    else if (seen.has(f.to)) out.push(issue('error', `${at}.to`, `${f.to} is filled twice`)); else seen.add(f.to);
    const kinds = ['value', 'header', 'from', 'coalesce', 'join', 'each'].filter((k) => f[k] !== undefined);
    if (kinds.length !== 1) { out.push(issue('error', at, 'choose one source: from, join, coalesce, header, value or each')); return; }
    const kind = kinds[0];
    if (kind === 'from' && !isValidSourcePath(String(f.from))) out.push(issue('error', `${at}.from`, 'is not a valid path'));
    if (kind === 'header' && !HEADER_NAME.test(String(f.header))) out.push(issue('error', `${at}.header`, 'is not a header name'));
    if ((kind === 'coalesce' || kind === 'join') && (!Array.isArray(f[kind]) || f[kind].length < 1 || f[kind].length > 8 || !f[kind].every((p) => isValidSourcePath(String(p))))) out.push(issue('error', `${at}.${kind}`, 'must list 1 to 8 valid paths'));
    if (kind === 'value' && !(['string', 'number', 'boolean'].includes(typeof f.value) && String(f.value).length <= 200)) out.push(issue('error', `${at}.value`, 'must be short text, a number or yes/no'));
    if (kind === 'each') {
      if (nested) out.push(issue('error', at, 'a list cannot hold another list'));
      else if (!isValidSourcePath(String(f.each))) out.push(issue('error', `${at}.each`, 'is not a valid path'));
      else checkFields(f.fields, `${at}.fields`, out, { nested: true });
    } else if (f.fields !== undefined) out.push(issue('error', `${at}.fields`, 'only a list (each) has inner fields'));
    if (f.transform !== undefined && !TRANSFORM_NAMES.includes(f.transform)) out.push(issue('error', `${at}.transform`, `must be one of ${TRANSFORM_NAMES.join(', ')}`));
    if (f.map !== undefined) {
      const m = f.map;
      if (!m || typeof m !== 'object' || !m.values || typeof m.values !== 'object' || Array.isArray(m.values) || Object.keys(m.values).length > 50) out.push(issue('error', `${at}.map`, 'needs a values object with at most 50 entries'));
    }
  });
}

/** @returns {{ severity: 'error' | 'warning', path: string, message: string }[]} */
export function validateInboundRules(rules, { eventTypes = [], genericEvent = 'connector.event' } = {}) {
  const out = [];
  if (!Array.isArray(rules)) return [issue('error', 'rules', 'must be a list')];
  if (rules.length > KIT_LIMITS.maxRules) out.push(issue('error', 'rules', `a connector can have at most ${KIT_LIMITS.maxRules} rules`));
  const ids = new Set(); const catchAlls = [];
  rules.forEach((rule, i) => {
    const at = `rules[${i}]`;
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) { out.push(issue('error', at, 'must be an object')); return; }
    if (!RULE_ID.test(String(rule.id ?? ''))) out.push(issue('error', `${at}.id`, 'must be lowercase letters, digits, - or _ and start with a letter')); else if (ids.has(rule.id)) out.push(issue('error', `${at}.id`, `${rule.id} is used twice`)); else ids.add(rule.id);
    if (rule.name !== undefined && (typeof rule.name !== 'string' || rule.name.length > 80)) out.push(issue('error', `${at}.name`, 'must be text of at most 80 characters'));
    if (![...eventTypes, genericEvent].includes(rule.event)) out.push(issue('error', `${at}.event`, `must be a platform event type or ${genericEvent}`));
    if (rule.eventName !== undefined && !EVENT_NAME.test(String(rule.eventName))) out.push(issue('error', `${at}.eventName`, 'may contain letters, digits and . _ : / -'));
    checkCondition(rule.when, `${at}.when`, out);
    if (rule.when === undefined) catchAlls.push(i);
    checkFields(rule.fields, `${at}.fields`, out);
    if (rule.occurredAt !== undefined) {
      const o = rule.occurredAt;
      if (!o || typeof o !== 'object' || (!o.from && !o.header) || (o.from && !isValidSourcePath(String(o.from))) || (o.header && !HEADER_NAME.test(String(o.header)))) out.push(issue('error', `${at}.occurredAt`, 'needs a from path or a header'));
    }
    if (rule.eventId !== undefined) {
      const e = rule.eventId;
      if (!e || !['body', 'header'].includes(e.source) || (e.source === 'header' ? !HEADER_NAME.test(String(e.key)) : !isValidSourcePath(String(e.key)))) out.push(issue('error', `${at}.eventId`, 'needs a source (header or body) and a key'));
    }
    const required = REQUIRED_TARGETS[rule.event];
    if (required && Array.isArray(rule.fields)) {
      const have = new Set(rule.fields.map((f) => f?.to));
      for (const target of required) if (!have.has(target)) out.push(issue('error', `${at}.fields`, `${rule.event} needs ${target}`));
    }
  });
  if (catchAlls.length > 0 && catchAlls[0] !== rules.length - 1) out.push(issue('warning', `rules[${catchAlls[0]}]`, 'a rule without a condition matches every request, so the rules after it are never used'));
  return out;
}

/** @returns {{ severity: 'error' | 'warning', path: string, message: string }[]} */
/** @param {any} rules @param {{ eventTypes?: readonly string[] }} [options] */
export function validateOutboundRules(rules, { eventTypes = [] } = {}) {
  const out = [];
  if (!Array.isArray(rules)) return [issue('error', 'outboundRules', 'must be a list')];
  if (rules.length > KIT_LIMITS.maxOutboundRules) out.push(issue('error', 'outboundRules', `at most ${KIT_LIMITS.maxOutboundRules} rules`));
  const ids = new Set();
  rules.forEach((rule, i) => {
    const at = `outboundRules[${i}]`;
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) { out.push(issue('error', at, 'must be an object')); return; }
    if (!RULE_ID.test(String(rule.id ?? ''))) out.push(issue('error', `${at}.id`, 'must be lowercase letters, digits, - or _ and start with a letter')); else if (ids.has(rule.id)) out.push(issue('error', `${at}.id`, `${rule.id} is used twice`)); else ids.add(rule.id);
    if (!Array.isArray(rule.events) || rule.events.length === 0 || rule.events.length > 12 || !rule.events.every((e) => e === '*' || eventTypes.includes(e))) out.push(issue('error', `${at}.events`, 'list 1 to 12 platform events, or *'));
    checkCondition(rule.when ? { source: 'body', ...rule.when } : undefined, `${at}.when`, out, { allowHeader: false });
    if (rule.body === undefined || rule.body === null || typeof rule.body !== 'object') { out.push(issue('error', `${at}.body`, 'must be a JSON object or list')); return; }
    if (Buffer.byteLength(JSON.stringify(rule.body)) > KIT_LIMITS.maxBodyTemplateBytes) out.push(issue('error', `${at}.body`, `is larger than ${KIT_LIMITS.maxBodyTemplateBytes} bytes`));
    for (const p of placeholdersOf(rule.body)) {
      if (!TEMPLATE_ROOTS.includes(p.split(/[.[]/)[0])) out.push(issue('error', `${at}.body`, `{{${p}}} must start with event. or data.`));
      else if (!isValidSourcePath(p)) out.push(issue('error', `${at}.body`, `{{${p}}} is not a valid path`));
    }
  });
  return out;
}

export const hasErrors = (issues) => issues.some((x) => x.severity === 'error');
