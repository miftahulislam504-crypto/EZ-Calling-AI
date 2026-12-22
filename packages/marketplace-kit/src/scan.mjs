// A listing is read by other businesses, so it must not carry anything private. The scan looks at every sentence a customer or a team member would see.
// It is deliberately cautious: a false alarm costs the publisher one edit, a missed phone number costs a customer their privacy.

/** The check digit of payment cards, so a long phone number is not mistaken for a card. */
function luhn(digits) {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) { let d = Number(digits[digits.length - 1 - i]); if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return sum % 10 === 0;
}

const PATTERNS = Object.freeze([
  { kind: 'email', label: 'an email address', re: /[^\s@]+@[^\s@]+\.[A-Za-z]{2,}/ },
  { kind: 'url', label: 'a web address', re: /(?:https?:\/\/|www\.)\S+/i },
  { kind: 'card', label: 'a card number', test: (s) => [...s.matchAll(/(?:\d[ -]?){13,19}/g)].some((m) => luhn(m[0].replace(/\D/g, ''))) },
  { kind: 'phone', label: 'a phone number', re: /\+\d[\d\s-]{6,}\d|(?<![\d])0?1[3-9]\d{8}(?!\d)|(?<![\d])\d{7,}(?!\d)|[০-৯]{7,}/ },
  { kind: 'secret_request', label: 'a request for a password, PIN or one-time code', re: /\b(?:otp|one[- ]time (?:code|password)|password|passcode|cvv|pin number|card number)\b|পাসওয়ার্ড|ওটিপি|পিন নম্বর|কার্ড নম্বর/i },
]);

/** What is wrong with one piece of text, as a list of { kind, label }. An empty list means nothing was found. */
export function scanText(text) {
  const s = String(text ?? '');
  if (!s) return [];
  return PATTERNS.filter((p) => (p.test ? p.test(s) : p.re.test(s))).map(({ kind, label }) => ({ kind, label }));
}

/** The fields of each box that people read or hear. Translations are scanned for every box. */
const TEXT_FIELDS = Object.freeze({
  voice_prompt: ['text'], dtmf_input: ['prompt'], agent_transfer: ['announce'], end_call: ['goodbye'], create_ticket: ['title', 'description'], notify_staff: ['title', 'body'], place_call: ['greeting', 'spokenName'],
});

/** @returns {{ clean: boolean, findings: { nodeId: string | null, field: string, kind: string, label: string }[] }} */
export function scanDefinition(definition) {
  const findings = [];
  const add = (nodeId, field, text) => { for (const f of scanText(text)) findings.push({ nodeId, field, ...f }); };
  for (const node of definition?.nodes ?? []) {
    const c = node.config ?? {};
    add(node.id, 'label', node.label);
    for (const field of TEXT_FIELDS[node.type] ?? []) add(node.id, field, c[field]);
    if (node.type === 'dtmf_input') for (const k of c.keys ?? []) add(node.id, 'key label', k?.label);
    for (const [code, text] of Object.entries(c.translations ?? {})) add(node.id, `translations.${code}`, text);
  }
  return { clean: findings.length === 0, findings };
}

/** Listing words (title, summary, description, tags) must not carry contact details either. */
export function scanListingText(fields) {
  const findings = [];
  for (const [field, value] of Object.entries(fields)) for (const text of Array.isArray(value) ? value : [value]) for (const f of scanText(text)) findings.push({ nodeId: null, field, ...f });
  return { clean: findings.length === 0, findings };
}
