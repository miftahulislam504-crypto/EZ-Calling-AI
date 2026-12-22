// Workflow translations. A box that speaks (a prompt, a keypad question, a goodbye, a transfer announcement) keeps its Bangla wording in the usual field and may carry
// `translations: { en: '...', syl: '...' }` beside it. The call picks the wording of its language and uses the Bangla wording when a translation is missing.

/** The box types that speak, and the field that holds their main wording. */
export const TRANSLATABLE = Object.freeze({ voice_prompt: 'text', dtmf_input: 'prompt', end_call: 'goodbye', agent_transfer: 'announce' });

/** @returns {{ field: string, text: string } | null} the wording of a box that can be translated and has some. */
export function translatableText(node) {
  const field = TRANSLATABLE[node?.type];
  const text = field ? node.config?.[field] : null;
  return field && typeof text === 'string' && text.trim() ? { field, text } : null;
}

/** The text a call speaks for a box: the translation of its language, else null (the caller then uses the Bangla wording). */
export const translationFor = (translations, language) => (language && language !== 'bn' && typeof translations?.[language] === 'string' && translations[language].trim() ? translations[language] : null);

/** Problems with a translations object, as plain sentences. `codes` are the language codes of the catalog (passed in, so the kit stays free of imports); the wording must stay within `max` characters. */
export function checkTranslations(translations, { label = 'The translations', codes = [], max = 600 } = {}) {
  if (translations === undefined || translations === null) return [];
  if (typeof translations !== 'object' || Array.isArray(translations)) return [`${label} must be a list of languages with their wording`];
  const problems = [];
  for (const [code, text] of Object.entries(translations)) {
    if (code === 'bn') problems.push(`${label}: Bangla is the box's own wording, not a translation`);
    else if (!codes.includes(code)) problems.push(`${label}: ${code} is not a language the platform knows`);
    else if (typeof text !== 'string') problems.push(`${label}: the ${code} wording must be text`);
    else if (text.length > max) problems.push(`${label}: the ${code} wording is longer than ${max} characters`);
  }
  return problems;
}

/** For each box that speaks: which of the given languages it has no wording for. Boxes without any text are not listed. */
export function translationCoverage(definition, codes) {
  const wanted = codes.filter((c) => c !== 'bn');
  const boxes = (definition?.nodes ?? []).map((n) => ({ n, t: translatableText(n) })).filter((x) => x.t);
  const rows = boxes.map(({ n }) => ({ nodeId: n.id, label: n.label, type: n.type, missing: wanted.filter((c) => translationFor(n.config?.translations, c) === null) }));
  const total = boxes.length * wanted.length; const missing = rows.reduce((sum, r) => sum + r.missing.length, 0);
  return { boxes: boxes.length, languages: wanted, missing, complete: total === 0 ? 1 : (total - missing) / total, rows: rows.filter((r) => r.missing.length) };
}
