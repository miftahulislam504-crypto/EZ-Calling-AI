// Minimal schema validation. Objects are strict by default: unknown keys are rejected,
// which blocks mass-assignment of fields such as role or business_id.
export { normalizePhone, maskPhone } from './phone.mjs';

/**
 * @typedef {{ path: string, message: string }} FieldError
 * @typedef {{ kind: string, optional?: boolean, shape?: Record<string, Schema>, parse: (value: unknown, path: string, errors: FieldError[]) => unknown }} Schema
 */

const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LOCALES = Object.freeze(['bn-BD', 'en-US', 'en-GB']);

/** @param {FieldError[]} errors @param {string} path @param {string} message */
const fail = (errors, path, message) => { errors.push({ path: path || '(root)', message }); return undefined; };

/** @param {{ min?: number, max?: number, trim?: boolean, pattern?: RegExp, patternMessage?: string }} [o] */
function string(o = {}) {
  const { min = 0, max = 10_000, trim = true, pattern, patternMessage } = o;
  return /** @type {Schema} */ ({
    kind: 'string',
    parse(value, path, errors) {
      if (typeof value !== 'string') return fail(errors, path, 'must be a string');
      const out = trim ? value.trim() : value;
      if (out.length < min) return fail(errors, path, min === 1 ? 'is required' : `must be at least ${min} characters`);
      if (out.length > max) return fail(errors, path, `must be at most ${max} characters`);
      // Control characters are never valid in user-entered text.
      if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(out)) return fail(errors, path, 'contains invalid characters');
      if (pattern && !pattern.test(out)) return fail(errors, path, patternMessage ?? 'has an invalid format');
      return out;
    },
  });
}

const email = () => /** @type {Schema} */ ({
  kind: 'email',
  parse(value, path, errors) {
    const s = /** @type {string | undefined} */ (string({ min: 3, max: 254 }).parse(value, path, errors));
    if (s === undefined) return undefined;
    if (!EMAIL.test(s)) return fail(errors, path, 'must be a valid email address');
    return s;
  },
});

const uuid = () => /** @type {Schema} */ ({
  kind: 'uuid',
  parse(value, path, errors) {
    if (typeof value !== 'string' || !UUID.test(value)) return fail(errors, path, 'must be a valid identifier');
    return value.toLowerCase();
  },
});

/** @param {readonly string[]} values */
const oneOf = (values) => /** @type {Schema} */ ({
  kind: 'enum',
  values,
  parse(value, path, errors) {
    if (typeof value !== 'string' || !values.includes(value)) return fail(errors, path, `must be one of: ${values.join(', ')}`);
    return value;
  },
});

const boolean = () => /** @type {Schema} */ ({
  kind: 'boolean',
  parse: (value, path, errors) => (typeof value === 'boolean' ? value : fail(errors, path, 'must be true or false')),
});

/** A true/false switch that may also arrive as the text "true" or "false". Meant for query strings, where every value is text. */
const flag = () => /** @type {Schema} */ ({
  kind: 'boolean',
  parse: (value, path, errors) => (typeof value === 'boolean' ? value : value === 'true' ? true : value === 'false' ? false : fail(errors, path, 'must be true or false')),
});

/** @param {{ min?: number, max?: number }} [o] */
const integer = (o = {}) => /** @type {Schema} */ ({
  kind: 'integer',
  parse(value, path, errors) {
    const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isInteger(n)) return fail(errors, path, 'must be an integer');
    if (o.min !== undefined && n < o.min) return fail(errors, path, `must be at least ${o.min}`);
    if (o.max !== undefined && n > o.max) return fail(errors, path, `must be at most ${o.max}`);
    return n;
  },
});


/** @param {{ min?: number, max?: number }} [o] */
const number = (o = {}) => /** @type {Schema} */ ({
  kind: 'number',
  parse(value, path, errors) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fail(errors, path, 'must be a number');
    if (o.min !== undefined && value < o.min) return fail(errors, path, `must be at least ${o.min}`);
    if (o.max !== undefined && value > o.max) return fail(errors, path, `must be at most ${o.max}`);
    return value;
  },
});

const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

/** ISO 8601 date-time with an explicit offset. The parsed value is returned as a UTC ISO string. */
const datetime = () => /** @type {Schema} */ ({
  kind: 'datetime',
  parse(value, path, errors) {
    const message = 'must be an ISO 8601 date and time with a timezone, for example 2026-11-22T10:00:00Z';
    if (typeof value !== 'string' || !DATETIME.test(value) || Number.isNaN(Date.parse(value))) return fail(errors, path, message);
    return new Date(value).toISOString();
  },
});

/** @param {unknown} value @param {number} depth */
function jsonDepth(value, depth = 0) {
  if (value === null || typeof value !== 'object') return depth;
  const children = Array.isArray(value) ? value : Object.values(value);
  return children.reduce((max, child) => Math.max(max, jsonDepth(child, depth + 1)), depth + 1);
}

/** Free-form JSON object with a size and depth limit, for payloads whose shape the platform does not interpret. */
const jsonObject = ({ maxBytes = 16_384, maxDepth = 6 } = {}) => /** @type {Schema} */ ({
  kind: 'json',
  parse(value, path, errors) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return fail(errors, path, 'must be an object');
    if (Buffer.byteLength(JSON.stringify(value)) > maxBytes) return fail(errors, path, `must be at most ${maxBytes} bytes`);
    if (jsonDepth(value) > maxDepth) return fail(errors, path, `must not be nested deeper than ${maxDepth} levels`);
    return value;
  },
});

const timezone = () => /** @type {Schema} */ ({
  kind: 'timezone',
  parse(value, path, errors) {
    const message = 'must be an IANA timezone such as Asia/Dhaka';
    if (typeof value !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(value)) return fail(errors, path, message);
    try { new Intl.DateTimeFormat('en-US', { timeZone: value }); } catch { return fail(errors, path, message); }
    return value;
  },
});

const locale = () => oneOf(LOCALES);

/** @param {Schema} schema */
const optional = (schema) => /** @type {Schema} */ ({
  ...schema,
  optional: true,
  parse: (value, path, errors) => (value === undefined ? undefined : schema.parse(value, path, errors)),
});

/** @param {Record<string, Schema>} shape @param {{ strict?: boolean }} [o] */
function object(shape, o = {}) {
  const strict = o.strict ?? true;
  return /** @type {Schema} */ ({
    kind: 'object',
    shape,
    parse(value, path, errors) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return fail(errors, path, 'must be an object');
      const out = /** @type {Record<string, unknown>} */ ({});
      for (const [key, schema] of Object.entries(shape)) {
        const here = path ? `${path}.${key}` : key;
        const raw = /** @type {Record<string, unknown>} */ (value)[key];
        if (raw === undefined) {
          if (!schema.optional) fail(errors, here, 'is required');
          continue;
        }
        const parsed = schema.parse(raw, here, errors);
        if (parsed !== undefined) out[key] = parsed;
      }
      if (strict) {
        for (const key of Object.keys(value)) {
          if (!(key in shape)) fail(errors, path ? `${path}.${key}` : key, 'is not an allowed field');
        }
      }
      return out;
    },
  });
}

/** @param {Schema} item @param {{ min?: number, max?: number }} [o] */
const array = (item, o = {}) => /** @type {Schema} */ ({
  kind: 'array',
  item,
  parse(value, path, errors) {
    if (!Array.isArray(value)) return fail(errors, path, 'must be a list');
    if (o.min !== undefined && value.length < o.min) return fail(errors, path, `must contain at least ${o.min} items`);
    if (o.max !== undefined && value.length > o.max) return fail(errors, path, `must contain at most ${o.max} items`);
    return value.map((entry, i) => item.parse(entry, `${path}[${i}]`, errors));
  },
});

export const v = Object.freeze({ string, email, uuid, oneOf, boolean, flag, integer, number, datetime, jsonObject, timezone, locale, optional, object, array });

/**
 * @param {Schema} schema
 * @param {unknown} input
 * @returns {{ ok: boolean, value?: any, errors?: FieldError[] }}
 */
export function validate(schema, input) {
  const errors = /** @type {FieldError[]} */ ([]);
  const value = schema.parse(input, '', errors);
  return errors.length === 0 ? { ok: true, value } : { ok: false, errors };
}

/** Convert a schema into a JSON Schema fragment (used for OpenAPI generation). Nested objects, lists and enums are described too. */
export function toJsonSchema(/** @type {Schema} */ schema) {
  const typeOf = { integer: 'integer', number: 'number', boolean: 'boolean', array: 'array', object: 'object', json: 'object' };
  const describe = (/** @type {any} */ s) => {
    if (s.kind === 'object' && s.shape) return toJsonSchema(s);
    if (s.kind === 'array') return { type: 'array', items: s.item ? describe(s.item) : {} };
    return {
      type: typeOf[s.kind] ?? 'string',
      ...(s.kind === 'enum' && s.values ? { enum: s.values } : {}),
      ...(s.kind === 'email' ? { format: 'email' } : {}),
      ...(s.kind === 'uuid' ? { format: 'uuid' } : {}),
      ...(s.kind === 'datetime' ? { format: 'date-time' } : {}),
    };
  };
  const props = {};
  const required = [];
  for (const [key, s] of Object.entries(schema.shape ?? {})) {
    props[key] = describe(s);
    if (!s.optional) required.push(key);
  }
  return { type: 'object', additionalProperties: false, properties: props, required };
}
