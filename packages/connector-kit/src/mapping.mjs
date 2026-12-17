import { createHash } from 'node:crypto';
import { KIT_LIMITS, getPath, setPath } from './path.mjs';

// Field mapping: turns the JSON body of another system's request into the data of one platform event (plan 4.3 normalisation).
// A rule says when it applies, which platform event it produces and how each field is filled. Nothing here performs I/O.

const BANGLA_DIGITS = { '\u09E6': '0', '\u09E7': '1', '\u09E8': '2', '\u09E9': '3', '\u09EA': '4', '\u09EB': '5', '\u09EC': '6', '\u09ED': '7', '\u09EE': '8', '\u09EF': '9' };
const asciiDigits = (s) => String(s).replace(/[\u09E6-\u09EF]/g, (c) => BANGLA_DIGITS[c]);
const isEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function toNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v !== 'string') return undefined;
  const cleaned = asciiDigits(v).replace(/[,\s]/g, '').replace(/^[^\d.-]+/, '');
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return undefined;
  return Number(cleaned);
}

function toDatetime(v) {
  let ms;
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{9,13}$/.test(v.trim()))) { const n = Number(v); ms = n < 1e11 ? n * 1000 : n; } else if (typeof v === 'string') {
    let s = v.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += 'T00:00:00Z';
    else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s = `${s.replace(' ', 'T')}Z`; // no zone given: the other system is read as UTC
    ms = Date.parse(s);
  } else return undefined;
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

/** Conversions a field may apply. Each returns undefined when the value cannot be converted, which the rule then treats as missing. */
export const TRANSFORMS = Object.freeze({
  string: (v) => (typeof v === 'object' ? undefined : String(v)),
  number: toNumber,
  integer: (v) => { const n = toNumber(v); return n === undefined ? undefined : Math.trunc(n); },
  boolean: (v) => (typeof v === 'boolean' ? v : /^(true|yes|1)$/i.test(String(v)) ? true : /^(false|no|0)$/i.test(String(v)) ? false : undefined),
  lower: (v) => String(v).toLowerCase(),
  upper: (v) => String(v).toUpperCase(),
  trim: (v) => String(v).trim(),
  digits: (v) => asciiDigits(v).replace(/[^\d+]/g, ''),
  datetime: toDatetime,
  minor_to_major: (v) => { const n = toNumber(v); return n === undefined ? undefined : n / 100; },
  major_to_minor: (v) => { const n = toNumber(v); return n === undefined ? undefined : Math.round(n * 100); },
});
export const TRANSFORM_NAMES = Object.freeze(Object.keys(TRANSFORMS));

const lowerHeaders = (headers) => Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : v]));

/** Does the `when` of a rule hold for this request? A rule without `when` holds for every request. */
export function ruleMatches(when, { body, headers }) {
  if (!when) return true;
  const h = lowerHeaders(headers);
  const actual = when.source === 'header' ? h[String(when.key).toLowerCase()] : getPath(body, when.key);
  if (when.exists !== undefined) return !isEmpty(actual) === Boolean(when.exists);
  const s = isEmpty(actual) ? '' : String(actual);
  if (when.equals !== undefined) return s === String(when.equals);
  if (Array.isArray(when.in)) return when.in.map(String).includes(s);
  if (when.contains !== undefined) return s.includes(String(when.contains));
  return false;
}

/** The first rule, in order, whose `when` holds. */
export function selectRule(rules, request) {
  for (const rule of rules ?? []) if (ruleMatches(rule.when, request)) return rule;
  return null;
}

function valueOf(field, scope, headers) {
  if (Object.hasOwn(field, 'value')) return field.value;
  if (field.header) return headers[String(field.header).toLowerCase()];
  if (Array.isArray(field.coalesce)) { for (const p of field.coalesce) { const v = getPath(scope, p); if (!isEmpty(v)) return v; } return undefined; }
  if (Array.isArray(field.join)) {
    const parts = field.join.map((p) => getPath(scope, p)).filter((v) => !isEmpty(v) && typeof v !== 'object').map((v) => String(v).trim());
    return parts.length ? parts.join(field.sep ?? ' ') : undefined;
  }
  return getPath(scope, field.from);
}

function evaluate(field, scope, headers) {
  let value = valueOf(field, scope, headers);
  if (!isEmpty(value) && field.transform) value = TRANSFORMS[field.transform]?.(value);
  if (!isEmpty(value) && field.map && typeof field.map === 'object') {
    const key = String(value);
    if (Object.hasOwn(field.map.values ?? {}, key)) value = field.map.values[key];
    else if (field.map.default !== undefined) value = field.map.default;
    else if (!field.map.passThrough) value = undefined;
  }
  if (isEmpty(value) && field.default !== undefined) value = field.default;
  return value;
}

/** Fill the data of one event. @returns {{ ok: boolean, data: Record<string, any>, errors: { path: string, message: string }[] }} */
function buildData(fields, scope, headers, basePath = '') {
  const data = {}; const errors = [];
  for (const field of fields ?? []) {
    const at = `${basePath}${field.to}`;
    if (field.each) {
      const list = getPath(scope, field.each);
      if (!Array.isArray(list)) { if (field.required) errors.push({ path: at, message: `is required but ${field.each} is not a list in the request` }); continue; }
      const items = [];
      list.slice(0, KIT_LIMITS.maxArrayItems).forEach((element, i) => {
        const inner = buildData(field.fields, element, headers, `${at}[${i}].`);
        errors.push(...inner.errors); items.push(inner.data);
      });
      setPath(data, field.to, items);
      continue;
    }
    const value = evaluate(field, scope, headers);
    if (isEmpty(value)) { if (field.required) errors.push({ path: at, message: `is required but the request had no usable value${field.from ? ` at ${field.from}` : ''}` }); continue; }
    setPath(data, field.to, value);
  }
  return { ok: errors.length === 0, data, errors };
}

/** The id the other system gave this delivery (a header or a body path), or null. The caller falls back to a hash of the body. */
export function externalEventId(rule, { body, headers }) {
  const spec = rule.eventId; if (!spec) return null;
  const v = spec.source === 'header' ? lowerHeaders(headers)[String(spec.key).toLowerCase()] : getPath(body, spec.key);
  return isEmpty(v) || typeof v === 'object' ? null : String(v).slice(0, 100);
}

export const bodyHash = (rawBody) => createHash('sha256').update(rawBody ?? '').digest('hex');

/**
 * Apply one rule to one request.
 * @returns {{ ok: boolean, event: string, eventName: string, data: Record<string, any>, errors: { path: string, message: string }[], occurredAt: string | null, eventId: string | null }}
 */
export function mapRequest(rule, { body, headers }) {
  const h = lowerHeaders(headers);
  const built = buildData(rule.fields, body, h);
  let occurredAt = null;
  if (rule.occurredAt) {
    const raw = valueOf(rule.occurredAt, body, h);
    occurredAt = isEmpty(raw) ? null : toDatetime(raw) ?? null;
  }
  return { ok: built.ok, event: rule.event, eventName: rule.eventName ?? rule.id, data: built.data, errors: built.errors, occurredAt, eventId: externalEventId(rule, { body, headers: h }) };
}

/** Try a rule list against a sample request without sending anything. */
export function dryRun(rules, request) {
  const rule = selectRule(rules, request);
  if (!rule) return { matched: null, ok: false, event: null, eventName: null, data: {}, errors: [], occurredAt: null, eventId: null };
  return { matched: { id: rule.id, name: rule.name ?? rule.id }, ...mapRequest(rule, request) };
}
