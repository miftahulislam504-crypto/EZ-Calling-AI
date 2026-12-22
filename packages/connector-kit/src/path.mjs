// Safe path reading and writing for JSON values. Paths look like `a.b[0].c`; `[*]` reads every element of an array.
// Reads only follow own properties, and the three prototype keys are refused, so a path can never reach shared objects.

export const KIT_LIMITS = Object.freeze({
  maxRules: 20, maxFieldsPerRule: 60, maxDepth: 4, maxReadDepth: 8, maxOutboundRules: 10, maxBodyTemplateBytes: 16_384, maxArrayItems: 100, maxStringLength: 2_000,
});

const BAD = new Set(['__proto__', 'constructor', 'prototype']);
const SEGMENT = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** @param {string} path @param {{ maxDepth?: number, allowIndex?: boolean }} [options] @returns {(string | number | '*')[] | null} null when the path is not valid */
export function parsePath(path, { maxDepth = KIT_LIMITS.maxReadDepth, allowIndex = true } = {}) {
  if (typeof path !== 'string' || path.length === 0 || path.length > 200) return null;
  const out = [];
  for (const part of path.split('.')) {
    const m = /^([A-Za-z_][A-Za-z0-9_-]*)((?:\[(?:\d{1,3}|\*)\])*)$/.exec(part);
    if (!m || BAD.has(m[1])) return null;
    out.push(m[1]);
    if (m[2]) {
      if (!allowIndex) return null;
      for (const idx of m[2].matchAll(/\[(\d{1,3}|\*)\]/g)) out.push(idx[1] === '*' ? '*' : Number(idx[1]));
    }
  }
  return out.length > 0 && out.length <= maxDepth * 3 ? out : null;
}

/** Value at a path, or undefined. With `[*]` the result is an array of the values found. */
export function getPath(root, path) {
  const segments = typeof path === 'string' ? parsePath(path) : path;
  if (!segments) return undefined;
  const walk = (value, i) => {
    if (i === segments.length) return value;
    const key = segments[i];
    if (key === '*') {
      if (!Array.isArray(value)) return undefined;
      return value.slice(0, KIT_LIMITS.maxArrayItems).map((item) => walk(item, i + 1));
    }
    if (typeof key === 'number') return Array.isArray(value) ? walk(value[key], i + 1) : undefined;
    if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key)) return undefined;
    return walk(value[key], i + 1);
  };
  return walk(root, 0);
}

/** Write `value` at a dotted object path (no indexes) and create the objects on the way. Returns false when the path is not allowed. */
export function setPath(target, path, value) {
  const segments = parsePath(path, { maxDepth: KIT_LIMITS.maxDepth, allowIndex: false });
  if (!segments || segments.length > KIT_LIMITS.maxDepth) return false;
  let node = target;
  segments.forEach((key, i) => {
    if (i === segments.length - 1) { node[key] = value; return; }
    if (node[key] === undefined || node[key] === null || typeof node[key] !== 'object' || Array.isArray(node[key])) node[key] = {};
    node = node[key];
  });
  return true;
}

export const isValidSourcePath = (path) => parsePath(path) !== null;
export const isValidTargetPath = (path) => { const s = parsePath(path, { maxDepth: KIT_LIMITS.maxDepth, allowIndex: false }); return s !== null && s.length <= KIT_LIMITS.maxDepth && SEGMENT.test(String(s[0])); };
