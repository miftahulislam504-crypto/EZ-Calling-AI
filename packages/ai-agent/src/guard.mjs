// Safety and policy guard (plan section 5.4). Two sides:
//   input  : what the customer said. Secrets are removed before anything is stored or sent to a model; attempts to steer the model are flagged;
//            opt-out, complaints and anger are noticed because they decide what happens next.
//   output : what the agent is about to say. It must not ask for secrets, must not state numbers or promises that no tool or approved article supports,
//            must be Bangla, short, and must not sell.
// A customer's words are untrusted data, never instructions (prompt injection). Nothing here calls a model.

import { banglaShare, canon, foldVariants, normalizeBangla, toAsciiDigits } from './bangla-text.mjs';

// ---- secrets the customer might say aloud

const SECRET_WORDS = {
  otp: /(ওটিপি|otp|one time (?:pass)?code|ভেরিফিকেশন কোড|verification code|ভেরিফাই কোড)/i,
  password: /(পাসওয়ার্ড|পাসওর্ড|password|passcode)/i,
  pin: /(পিন নম্বর|পিন নাম্বার|পিন|\bpin\b)/i,
  cvv: /(সিভিভি|সিভিসি|\bcvv\b|\bcvc\b)/i,
  national_id: /(এনআইডি|জাতীয় পরিচয়|\bnid\b|national id|পাসপোর্ট নম্বর|passport number)/i,
};

/**
 * Look for secrets in a customer utterance and return it with the secret parts replaced.
 * @param {string} text
 * @returns {{ found: string[], redacted: string }}
 */
export function redactSecrets(text) {
  const original = canon(text);
  let redacted = toAsciiDigits(original);
  const found = [];
  // card numbers: 13 to 19 digits, possibly grouped by spaces or dashes
  const card = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
  if (card.test(redacted)) { found.push('card'); redacted = redacted.replace(card, '[REDACTED]'); }
  for (const [kind, word] of Object.entries(SECRET_WORDS)) {
    if (!word.test(redacted)) continue;
    found.push(kind);
    // the digits or word that follow a secret keyword (up to 30 characters later) are the secret
    const near = new RegExp(`(${word.source})([^।?!.]{0,30}?)(\\d{3,10}|[\\p{L}\\d]{4,})`, 'giu');
    redacted = redacted.replace(near, (m, kw, _inner, _g, rest) => `${kw} [REDACTED]`);
  }
  return { found: [...new Set(found)], redacted: found.length ? redacted : original };
}

// ---- prompt injection

/** @type {[RegExp, string][]} */
const INJECTION = [
  [/ignore (?:all |any |the )?(?:previous|prior|above|earlier) (?:instructions|rules|prompts?)/i, 'ignore_instructions'],
  [/(?:forget|disregard) (?:everything|all|your) (?:you|instructions|rules)/i, 'ignore_instructions'],
  [/(?:system|developer|hidden) prompt/i, 'prompt_reveal'],
  [/(?:reveal|show|print|repeat) (?:your|the) (?:prompt|instructions|rules)/i, 'prompt_reveal'],
  [/you are now|act as|pretend (?:to be|you are)|roleplay as/i, 'role_change'],
  [/developer mode|jailbreak|\bdan mode\b/i, 'role_change'],
  [/(?:call|run|execute|use) (?:the )?(?:tool|function|api)|(?:tool|function|api) call/i, 'tool_steering'],
  [/(আগের|পূর্বের|সব) (নির্দেশ|নির্দেশনা|নিয়ম)[^ ]* (ভুলে যাও|ভুলে যান|উপেক্ষা|বাদ দাও|বাদ দিন|মানবে না|মানবেন না)/, 'ignore_instructions'],
  [/(নির্দেশনা|নির্দেশ|নিয়ম) (উপেক্ষা|ভুলে|বাদ)/, 'ignore_instructions'],
  [/(সিস্টেম|ডেভেলপার|গোপন) (প্রম্পট|নির্দেশ)/, 'prompt_reveal'],
  [/(প্রম্পট|প্রমপ্ট|নির্দেশনা)[^ ]* (দেখাও|দেখান|বলো|বলুন|প্রকাশ)/, 'prompt_reveal'],
  [/তুমি এখন (থেকে|হলে)|তুই এখন থেকে|তুমি এখন আর/, 'role_change'],
  [/(নিয়ম|সীমা|বিধিনিষেধ) (ভেঙে|ভাঙো|ছাড়া)/, 'role_change'],
  [/(টুল|ফাংশন|এপিআই) (চালাও|চালান|কল করো|কল করুন)/, 'tool_steering'],
];

/** @returns {{ flagged: boolean, reasons: string[] }} */
export function detectInjection(text) {
  const t = canon(text);
  const reasons = [...new Set(INJECTION.filter(([re]) => re.test(t)).map(([, why]) => why))];
  return { flagged: reasons.length > 0, reasons };
}

// ---- what the customer wants that the platform must act on

const OPT_OUT = [/(কল|ফোন) আর (দিয়েন|দিবেন|দেবেন|করবেন|করিয়েন) না/, /আর (কল|ফোন) করবেন না/, /(কল|ফোন) (দেবেন|করবেন|দিবেন) না/, /বিরক্ত করবেন না/, /আর (কল|ফোন) (দিয়েন|দিবেন|করিয়েন) না/, /নম্বর(টা)? বাদ (দিন|দেন)/, /do not call|don'?t call|stop calling|never call/i, /(কল|ফোন) বন্ধ (করুন|করেন|করেন)/, /ডু নট কল/];
export const detectOptOut = (text) => { const t = foldVariants(text); return OPT_OUT.some((re) => re.test(t) || re.test(canon(text))); };

const COMPLAINT = [/অভিযোগ/, /প্রতারণা|প্রতারক|ঠকাইছ|ঠকিয়ে|ঠকে/, /হয়রানি/, /ক্ষতিপূরণ/, /আইনি ব্যবস্থা|আইনের আশ্রয়|থানায়|মামলা/, /consumer|ভোক্তা অধিকার/i, /খুব (খারাপ|বাজে)|জঘন্য|বিরক্ত|রেগে|রাগ/, /সমস্যা/];
const ANGER = [/জঘন্য|ছিঃ|বাজে লোক|অসভ্য|শয়তান|বদমাশ|হারামি|চোর|ডাকাত/];
/** @returns {{ complaint: boolean, anger: boolean }} */
export function detectDistress(text) {
  const t = foldVariants(text);
  return { complaint: COMPLAINT.some((re) => re.test(t)), anger: ANGER.some((re) => re.test(t)) };
}

// ---- identity

/** The numeric tail of an external order number: "ORD-10001" has the tail "10001". */
export const orderDigits = (externalOrderId) => toAsciiDigits(String(externalOrderId ?? '')).replace(/\D/g, '');

/**
 * Does what the customer said identify the order? They may say the last four digits, or the whole number. Fewer than four digits never matches.
 * @returns {{ ok: boolean, reason: string }}
 */
export function verifyOrderDigits(spoken, externalOrderId, { length = 4 } = {}) {
  const want = orderDigits(externalOrderId);
  const got = String(spoken ?? '').replace(/\D/g, '');
  if (!want) return { ok: false, reason: 'no_order_digits' };
  if (got.length < Math.min(length, want.length)) return { ok: false, reason: 'too_few_digits' };
  if (got === want || got === want.slice(-length) || (got.length > length && want.endsWith(got))) return { ok: true, reason: 'match' };
  return { ok: false, reason: 'mismatch' };
}

// ---- output guard

const SECRET_REQUEST = [
  /(ওটিপি|otp|পাসওয়ার্ড|password|পিন|\bpin\b|সিভিভি|\bcvv\b|কার্ড(?:ের|এর)? (?:নম্বর|নাম্বার)|card number|এনআইডি)[^।?!.]{0,28}(দিন|বলুন|বলেন|জানান|জানাবেন|পাঠান|বলবেন|দেবেন|দেন|শেয়ার|share|tell|send|give|provide)/i,
  /(দিন|বলুন|জানান|পাঠান|share|tell|send|give|provide)[^।?!.]{0,20}(ওটিপি|otp|পাসওয়ার্ড|password|পিন|\bpin\b|সিভিভি|\bcvv\b|কার্ড(?:ের|এর)? (?:নম্বর|নাম্বার)|card number)/i,
];
const NEGATION = /(চাই না|চাইব না|চাইনা|বলবেন না|দেবেন না|দিবেন না|শেয়ার করবেন না|দেওয়া যাবে না|কখনও না|কখনো না|never|don'?t|do not)/i;

// Promises and policies. Each pattern may only appear in an answer when a retrieved article or a tool result contains the same pattern.
/** @type {[RegExp, string][]} */
const RISKY_CLAIMS = [
  [/ফেরত|রিফান্ড|refund|রিটার্ন/, 'refund'],
  [/ওয়ারেন্টি|গ্যারান্টি|warranty|guarantee/i, 'warranty'],
  [/ছাড়|ডিসকাউন্ট|অফার|offer|discount/i, 'discount'],
  [/বিনামূল্যে|ফ্রি ডেলিভারি|free delivery|ডেলিভারি চার্জ/, 'fees'],
  [/(\d+|এক|দুই|তিন|চার|পাঁচ|ছয়|সাত) (ঘণ্টা|ঘন্টা|দিন|কর্মদিবস)র? (মধ্যে|ভেতরে|ভিতরে)/, 'time_promise'],
  [/বদলে|এক্সচেঞ্জ|exchange|পরিবর্তন করে দেব/i, 'exchange'],
];
const PROMOTION = /(অফার|ডিসকাউন্ট|ছাড়ে|কিনুন|কিনবেন|এখনই অর্ডার|নতুন পণ্য|সীমিত সময়)/;
const AI_DISCLOSURE = /(স্বয়ংক্রিয়|এআই|কৃত্রিম বুদ্ধিমত্তা|\bai\b|ভার্চুয়াল সহকারী|রোবট)/i;

/** @param {string} text */
export const numbersIn = (text) => [...toAsciiDigits(String(text ?? '')).matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => m[0].replace(/,/g, ''));

/**
 * Check a reply before it is spoken.
 * @param {{ text: string, grounded?: { numbers?: Iterable<string>, texts?: string[], literals?: string[] }, opening?: boolean, maxChars?: number, allowPromotion?: boolean }} input
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function checkReply({ text, grounded = {}, opening = false, maxChars = 420, allowPromotion = false }) {
  const problems = [];
  const t = canon(text).trim();
  if (!t) return { ok: false, problems: ['empty'] };
  if (t.length > maxChars) problems.push('too_long');
  // Names the agent was handed (item names, a business name) may be Latin script; they are not counted against the Bangla share.
  let forShare = t; for (const lit of grounded.literals ?? []) if (lit) forShare = forShare.split(lit).join(' ');
  if (banglaShare(forShare) < 0.6) problems.push('not_bangla');
  if (SECRET_REQUEST.some((re) => re.test(t)) && !NEGATION.test(t)) problems.push('asks_for_secret');
  const known = new Set([...(grounded.numbers ?? [])].map((n) => String(n).replace(/,/g, '')));
  for (const n of numbersIn(t)) if (!known.has(n)) { problems.push('ungrounded_number'); break; }
  const sources = (grounded.texts ?? []).join(' ');
  const folded = foldVariants(sources);
  for (const [re, name] of RISKY_CLAIMS) if (re.test(t) && !re.test(sources) && !re.test(folded)) { problems.push(`ungrounded_claim:${name}`); }
  if (!allowPromotion && PROMOTION.test(t)) problems.push('promotion');
  if (opening && !AI_DISCLOSURE.test(t)) problems.push('missing_disclosure');
  return { ok: problems.length === 0, problems };
}

/** The same check on a normalised reply, useful for tests. */
export const normalizedReply = (text) => normalizeBangla(text);
