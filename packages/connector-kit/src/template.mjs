import { KIT_LIMITS, getPath } from './path.mjs';

// Outbound body templates: a JSON value whose strings may hold {{event.type}} or {{data.order_id}}. A string that is exactly one
// placeholder keeps the type of the value (a number stays a number); a longer string is filled in as text.

const PLACEHOLDER = /\{\{\s*([A-Za-z_][A-Za-z0-9_.\[\]*-]*)\s*\}\}/g;
const WHOLE = /^\{\{\s*([A-Za-z_][A-Za-z0-9_.\[\]*-]*)\s*\}\}$/;
export const TEMPLATE_ROOTS = Object.freeze(['event', 'data']);

/** Every placeholder path used by a template. */
export function placeholdersOf(template) {
  const found = new Set();
  const visit = (node) => {
    if (typeof node === 'string') for (const m of node.matchAll(PLACEHOLDER)) found.add(m[1]);
    else if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === 'object') Object.values(node).forEach(visit);
  };
  visit(template);
  return [...found];
}

const asText = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : String(v));

/** @returns {{ ok: boolean, value: any, missing: string[], bytes: number, error: string | null }} */
export function renderTemplate(template, context) {
  const missing = new Set();
  const lookup = (path) => { const v = getPath(context, path); if (v === undefined || v === null) missing.add(path); return v; };
  const fill = (node, depth) => {
    if (depth > 8) throw new Error('template is nested too deeply');
    if (typeof node === 'string') {
      const whole = WHOLE.exec(node);
      if (whole) { const v = lookup(whole[1]); return v === undefined ? null : v; }
      return node.replace(PLACEHOLDER, (_, p) => asText(lookup(p)));
    }
    if (Array.isArray(node)) return node.map((x) => fill(x, depth + 1));
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([k, x]) => [k, fill(x, depth + 1)]));
    return node;
  };
  try {
    const value = fill(template, 0);
    const bytes = Buffer.byteLength(JSON.stringify(value));
    if (bytes > KIT_LIMITS.maxBodyTemplateBytes) return { ok: false, value: null, missing: [...missing], bytes, error: `the filled in body is ${bytes} bytes; the limit is ${KIT_LIMITS.maxBodyTemplateBytes}` };
    return { ok: true, value, missing: [...missing], bytes, error: null };
  } catch (error) { return { ok: false, value: null, missing: [...missing], bytes: 0, error: String(error.message) }; }
}
