// Pure helpers for voice prompts: variable substitution, pronunciation dictionary and template checks.

const VARIABLE = /\{([a-z_]+)\}/g;
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Names used in a template, in order of first use. */
export const extractVariables = (text) => [...new Set([...String(text).matchAll(VARIABLE)].map((m) => m[1]))];

/** Replace {name} with values. A variable without a value is reported, never spoken as a blank. */
export function renderTemplate(text, values) {
  const missing = [];
  const out = String(text).replace(VARIABLE, (_, name) => {
    const value = values[name];
    if (value === undefined || value === null || value === '') { missing.push(name); return ''; }
    return String(value);
  });
  return { text: out.replace(/\s+/g, ' ').replace(/\s+([,।.!?])/g, '$1').trim(), missing };
}

/** Respell terms so text-to-speech says them correctly (brand names, English words). Longest terms are applied first. */
export function applyPronunciations(text, entries) {
  let out = text;
  for (const entry of [...entries].sort((a, b) => b.term.length - a.term.length)) out = out.replace(new RegExp(escapeRegExp(entry.term), 'gi'), entry.spoken);
  return out;
}

/** Problems with a template for a slot: unknown variables, and variables in a slot that must stay static. */
export function checkTemplate(text, slot) {
  const problems = [];
  const used = extractVariables(text);
  for (const name of used) if (!slot.variables.includes(name)) problems.push(`{${name}} is not available in this prompt. Allowed: ${slot.variables.length ? slot.variables.map((n) => `{${n}}`).join(', ') : 'none'}`);
  if (/[{}]/.test(String(text).replace(VARIABLE, ''))) problems.push('contains a stray brace; variables look like {business_name}');
  return problems;
}
