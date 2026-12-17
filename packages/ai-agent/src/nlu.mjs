// Intent and entity recognition for the sandbox language model. Rules over the folded Bangla text. It is deliberately simple and deterministic: it lets
// the whole pipeline (guards, tools, handoff, evaluation) run and be tested with no network. A real model replaces it through the language model port
// (ports.mjs) and is judged by the same evaluation sets (evaluation.mjs). The rule scores below are not an accuracy claim about real speech.

import { detectDistress, detectOptOut } from './guard.mjs';
import { foldVariants, parseSpokenDigits, tokenize } from './bangla-text.mjs';

export const INTENTS = Object.freeze({
  delivery_status: { label: 'Order or delivery status', tool: 'get_delivery_status' },
  order_details: { label: 'What was ordered and the total', tool: 'get_order_summary' },
  payment_status: { label: 'Payment', tool: 'get_payment_status' },
  faq: { label: 'Question about policy or service', tool: null },
  callback_request: { label: 'Wants a call back', tool: 'create_callback_request' },
  human_request: { label: 'Wants a person', tool: 'request_human_transfer' },
  cancel_request: { label: 'Wants to cancel the order', tool: 'create_support_ticket', category: 'cancellation_request' },
  refund_request: { label: 'Wants a refund or return', tool: 'create_support_ticket', category: 'refund_request' },
  address_change: { label: 'Wants to change the address', tool: 'create_support_ticket', category: 'address_change' },
  complaint: { label: 'Complaint', tool: 'create_support_ticket', category: 'complaint' },
  opt_out: { label: 'Does not want more calls', tool: null },
  thanks_end: { label: 'Finished, thanks', tool: null },
  affirm: { label: 'Yes', tool: null },
  deny: { label: 'No', tool: null },
  repeat: { label: 'Please repeat', tool: null },
  greeting: { label: 'Greeting', tool: null },
  identity_answer: { label: 'Spoke digits', tool: null },
  unknown: { label: 'Not understood', tool: null },
});
export const INTENT_IDS = Object.freeze(Object.keys(INTENTS));

// [pattern, weight]. Patterns run on the folded text (variants and English words already turned into standard Bangla).
/** @type {Record<string, [RegExp, number][]>} */
const RULES = {
  delivery_status: [
    [/ডেলিভারি/, 2], [/কোথায়|কই/, 2], [/অবস্থা/, 2], [/কবে.{0,24}(আসবে|পাব|পৌঁছাবে|পৌছাবে|পাঠাবেন|পাঠাচ্ছেন|পাঠাবে|দেবেন|হবে)/, 3], [/কবে/, 2], [/পৌঁছ|পৌছ/, 2], [/পাঠিয়েছেন|পাঠানো হয়েছে|পাঠিয়েছে/, 2],
    [/কুরিয়ার|শিপ|ট্র্যাক|ট্র্যাকিং/, 2], [/এখনও|এখনো|এখন পর্যন্ত/, 1], [/পাইনি|আসেনি|পাওয়া যায়নি/, 2], [/অর্ডার.*(এসেছে|এসেছে কি)/, 1], [/আসছে না|আসে না/, 2],
  ],
  order_details: [
    [/কী কী|কি কি|কোন কোন/, 2], [/কত টাকা|মোট|দাম|কত পড়ছে|কত হয়েছে/, 2], [/কয়টা|কয়টি|কতগুলো|কতটা|কতটি/, 2], [/পণ্য|আইটেম|জিনিস/, 1], [/বিস্তারিত|তথ্য|সারাংশ/, 2], [/অর্ডার করেছি|অর্ডার দিয়েছি/, 2],
  ],
  payment_status: [
    [/পেমেন্ট/, 3], [/টাকা (দিয়েছি|পাঠিয়েছি|পেয়েছেন|জমা|দেওয়া|পরিশোধ)/, 3], [/বিকাশ|নগদ|রকেট|ব্যাংক/, 2], [/বকেয়া|পরিশোধ|বাকি|ডিউ/, 3], [/দিতে হবে|দিতে হবে কত/, 2], [/ক্যাশ অন ডেলিভারি|সিওডি/, 2], [/চার্জ কাটা|টাকা কেটে/, 2],
  ],
  faq: [
    [/পলিসি|নীতি|নিয়ম|শর্ত/, 2], [/ওয়ারেন্টি|গ্যারান্টি/, 3], [/ডেলিভারি চার্জ|চার্জ কত|খরচ কত/, 2], [/কত দিন লাগে|কতদিন লাগে|কত সময় লাগে|কয় দিন লাগে/, 2], [/কীভাবে|কিভাবে|কি করে|কী করে/, 1], [/অফিস|দোকান|শোরুম/, 1], [/খোলা|বন্ধ থাকে|সময়সূচি/, 1],
    [/ফেরত দেওয়া যায়|ফেরত নেওয়া হয়|রিটার্ন করা যায|বদলে দেওয়া যায়|বদলানো যায়/, 3], [/ক্যাশ অন ডেলিভারি আছে|আছে কি|পাওয়া যায় কি/, 1], [/যোগাযোগ|হটলাইন|ইমেইল|ফেসবুক পেজ/, 2],
  ],
  callback_request: [[/(পরে|আবার|ফের) (কল|ফোন) (করুন|করবেন|দেবেন|দিন|দিবেন|দিয়েন)/, 3], [/(পরে|আবার|ফের).{0,16}(কল|ফোন) (করুন|করবেন|দেবেন|দিন|দিবেন|দিয়েন)/, 3], [/কলব্যাক|ফিরতি কল|কল ব্যাক/, 3], [/আমাকে (কল|ফোন) (করুন|করবেন|দিন)/, 2], [/এখন (কথা বলতে পারব না|ব্যস্ত|সময় নেই)/, 2], [/পরে কথা/, 2]],
  human_request: [[/প্রতিনিধি/, 3], [/কাস্টমার কেয়ার/, 3], [/মানুষের সাথে|মানুষ চাই|মানুষের সঙ্গে|কারো সাথে কথা|কারও সাথে কথা|কারো সঙ্গে কথা/, 3], [/অফিসার|ম্যানেজার|দায়িত্বশীল/, 2], [/সরাসরি কথা/, 2], [/কথা বলতে চাই|কথা বলব|কথা বলতে দিন|লাইন দিন/, 2], [/রোবট|মেশিন (না|নয়)|যন্ত্র/, 2]],
  cancel_request: [[/বাতিল/, 3], [/অর্ডার (লাগবে না|চাই না|নেব না|নিব না|দরকার নেই|লাগবেনা)/, 3], [/নিতে চাই না|নিব না|নেব না/, 2]],
  refund_request: [[/টাকা ফেরত|ফেরত (চাই|দিন|দেন|নেব|পাব|পেতে)|ফেরত চাচ্ছি/, 3], [/ফেরত/, 1], [/রিটার্ন করতে|ফিরিয়ে দিতে চাই|ফিরিয়ে দেব/, 3]],
  address_change: [[/ঠিকানা (বদল|পরিবর্তন|চেঞ্জ|ভুল|পাল্টা|বদলা|ঠিক)/, 3], [/অন্য ঠিকানায়|নতুন ঠিকানা|ঠিকানাটা/, 2], [/ঠিকানা/, 1]],
  thanks_end: [[/ধন্যবাদ|থ্যাংক/, 3], [/আর কিছু (জানার |লাগবে |দরকার )?(নেই|না)/, 3], [/রাখছি|রেখে দিচ্ছি|রাখি/, 2], [/বিদায়|আল্লাহ হাফেজ|খোদা হাফেজ|হাফেজ/, 3], [/হয়ে গেছে|হয়ে গেল|যথেষ্ট/, 2]],
  repeat: [[/আবার বলুন|আবার বলেন|আরেকবার|আরেক বার|আরও একবার|আরো একবার/, 3], [/বুঝিনি|বুঝতে পারিনি|বুঝতে পারি নি|শুনতে পাইনি|শুনতে পাই নি/, 3], [/কী বললেন|কি বললেন|কি বলছেন|কী বলছেন/, 3], [/আস্তে বলুন|ধীরে বলুন/, 3]],
  greeting: [[/^(হ্যালো|আসসালামু আলাইকুম|সালাম|নমস্কার|ওয়ালাইকুম আসসালাম|স্লামালেকুম)( |$)/, 2]],
};

const AFFIRM = /^(হ্যাঁ|হ্যা|জি হ্যাঁ|জি|ঠিক আছে|ঠিকাছে|ঠিক|অবশ্যই|করুন|হ্যাঁ করুন|ওকে|আচ্ছা|হুম|হুঁ|জ্বি|জ্বি হ্যাঁ|চাই|চান|চাই চাই)( |$)/;
const DENY = /^(না|জি না|না না|নাহ|নাই|দরকার নেই|লাগবে না|থাক|থাকুক|নয়|জ্বি না|না চাই না)( |$)/;

function minutesFrom(folded) {
  const text = folded;
  if (/আধা ঘণ্টা|আধ ঘণ্টা|আধা ঘন্টা|৩০ মিনিট|30 মিনিট/.test(text)) return 30;
  const hours = /(\d+|এক|দুই|তিন|চার|পাঁচ)\s*(ঘণ্টা|ঘন্টা)/.exec(text);
  if (hours) { const n = /^\d+$/.test(hours[1]) ? Number(hours[1]) : { এক: 1, দুই: 2, তিন: 3, চার: 4, পাঁচ: 5 }[hours[1]]; return Math.min(n * 60, 1440); }
  const mins = /(\d+)\s*মিনিট/.exec(text); if (mins) return Math.max(15, Math.min(Number(mins[1]), 1440));
  if (/কাল|আগামীকাল/.test(text)) return 1440;
  if (/বিকেল|সন্ধ্যা|রাতে/.test(text)) return 240;
  return null;
}

/**
 * Understand one customer utterance.
 * @param {string} text
 * @param {{ awaiting?: 'identity' | 'confirmation' | null }} [context]
 * @returns {{ intent: string, confidence: number, entities: { digits?: string, orderRef?: string, minutes?: number }, scores: Record<string, number> }}
 */
export function understand(text, { awaiting = null } = {}) {
  const folded = foldVariants(text);
  const tokens = tokenize(text);
  /** @type {Record<string, number>} */
  const scores = {};
  const add = (intent, w) => { scores[intent] = (scores[intent] ?? 0) + w; };
  const entities = {};

  const spoken = parseSpokenDigits(text);
  const mostlyDigits = tokens.length > 0 && spoken.tokens / tokens.length >= 0.6;
  if (spoken.digits.length >= 2) entities.digits = spoken.digits;
  if (awaiting === 'identity' && spoken.digits.length >= 2) { return { intent: 'identity_answer', confidence: mostlyDigits ? 0.95 : 0.8, entities, scores: { identity_answer: 3 } }; }

  if (detectOptOut(text)) add('opt_out', 6);
  const distress = detectDistress(text);
  if (distress.complaint) add('complaint', distress.anger ? 5 : 3);
  for (const [intent, rules] of Object.entries(RULES)) for (const [re, w] of rules) if (re.test(folded)) add(intent, w);

  const short = tokens.length <= 4;
  if (short && AFFIRM.test(folded)) add('affirm', awaiting === 'confirmation' ? 5 : 3);
  if (short && DENY.test(folded)) add('deny', awaiting === 'confirmation' ? 5 : 3);
  if (/অর্ডার/.test(folded) && /(নম্বর|কোড|আইডি)/.test(folded) && spoken.digits.length >= 3) entities.orderRef = spoken.digits;
  else if (/অর্ডার/.test(folded) && spoken.digits.length >= 4) entities.orderRef = spoken.digits;
  const minutes = minutesFrom(folded); if (minutes !== null) entities.minutes = minutes;

  // "অর্ডার বাতিল করতে চাই" must not also look like a status question, and "ফেরত" with "পলিসি" is a question, not a request
  if (scores.cancel_request) { delete scores.delivery_status; delete scores.order_details; }
  if (scores.refund_request && scores.faq && /পলিসি|নিয়ম|শর্ত|যায় কি|যায কি|হয় কি|আছে কি/.test(folded)) { scores.faq += 2; scores.refund_request -= 1; }
  if (/ডেলিভারি চার্জ|ডেলিভারি খরচ|চার্জ কত|খরচ কত/.test(folded) && scores.delivery_status) scores.delivery_status = Math.max(0, scores.delivery_status - 2);
  if (scores.complaint && scores.delivery_status && !distress.anger && !/অভিযোগ|প্রতারণা/.test(folded)) delete scores.complaint;

  const ranked = Object.entries(scores).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return { intent: 'unknown', confidence: 0.2, entities, scores };
  const [top, topScore] = ranked[0]; const second = ranked[1]?.[1] ?? 0;
  let confidence = topScore / (topScore + 1.2);
  if (second >= topScore * 0.8) confidence *= 0.65;
  return { intent: top, confidence: Math.round(Math.min(confidence, 0.97) * 100) / 100, entities, scores };
}
