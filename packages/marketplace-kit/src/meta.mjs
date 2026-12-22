import { scanListingText } from './scan.mjs';

/** A short ascii name for a web address: "Order confirmation, short" becomes "order-confirmation-short". */
export function slugify(text) {
  const s = String(text ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return s.length >= 3 ? s : '';
}

export const normalizeTags = (tags, { max = 6, length = 24 } = {}) => [...new Set((tags ?? []).map((t) => String(t).trim().toLowerCase().replace(/[^a-z0-9 -]+/g, '').replace(/\s+/g, '-')).filter((t) => t.length >= 2 && t.length <= length))].slice(0, max);

/** Problems with the words of a listing, as plain sentences. */
export function checkListingMeta({ title, summary, description, tags }, limits) {
  const problems = [];
  const len = (v, min, max, label) => { const n = String(v ?? '').trim().length; if (n < min) problems.push(`${label} needs at least ${min} characters`); else if (n > max) problems.push(`${label} can have at most ${max} characters`); };
  len(title, limits.title.min, limits.title.max, 'The title'); len(summary, limits.summary.min, limits.summary.max, 'The summary');
  if (String(description ?? '').length > limits.description.max) problems.push(`The description can have at most ${limits.description.max} characters`);
  if ((tags ?? []).length > limits.tags.max) problems.push(`Use at most ${limits.tags.max} tags`);
  for (const f of scanListingText({ title, summary, description, tags }).findings) problems.push(`The ${f.field} contains ${f.label}. Remove it`);
  return problems;
}
