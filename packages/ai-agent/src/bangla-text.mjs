// Bangla text handling for the AI voice agent (plan section 5). Everything here is pure and has no I/O.
// Speech recognition output is messy: Bangla and Latin digits, zero-width characters, mixed punctuation, and English words inside Bangla sentences
// (code-switching). Every comparison in the agent (intents, retrieval, guards) works on the normalised form produced here.

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;

/** Bangla digits to ASCII digits. */
export const toAsciiDigits = (text) => String(text ?? '').replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));

/**
 * Normal form used for matching: NFC letters, no zero-width marks, ASCII digits, one space between words, Latin text in lower case,
 * and punctuation (including the danda) turned into spaces.
 */
export function normalizeBangla(text) {
  // NFC writes the three nukta letters (ড়, ঢ়, য়) as base letter plus nukta. The same form is used in every source file of this package,
  // so a pattern written in the source matches text that came from speech recognition. tests/unit/ai-text.test.mjs checks that no source uses the precomposed forms.
  let t = canon(text);
  t = toAsciiDigits(t).toLowerCase();
  t = t.replace(/[।|,.;:!?"'“”‘’()\[\]{}<>\/\\@#$%^&*_+=~`]/g, ' ').replace(/-/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}

/** Composed form without zero-width marks. Punctuation and digits are left as they are. */
export const canon = (text) => String(text ?? '').normalize('NFC').replace(ZERO_WIDTH, '');

export const tokenize = (text) => (normalizeBangla(text) ? normalizeBangla(text).split(' ') : []);

/** Words that carry no meaning for matching. */
export const STOPWORDS = new Set(['আমি', 'আমার', 'আমাকে', 'আপনি', 'আপনার', 'আপনারা', 'এই', 'ওই', 'এটা', 'ওটা', 'এটি', 'যে', 'যা', 'কি', 'কী', 'ও', 'এবং', 'আর', 'তো', 'যদি', 'হয়', 'হবে', 'হলে', 'করে', 'করুন', 'দিন', 'জন্য', 'থেকে', 'একটু', 'একটা', 'টা', 'টি',
  // question and helper words that say nothing about the topic: they would dilute a match ("রিটার্ন করা যায় কি" is about returns, not about "করা")
  'করা', 'যায়', 'যাবে', 'পারি', 'পারেন', 'পারব', 'কত', 'কখন', 'কেমন', 'কেন', 'কোন', 'নাকি', 'কিনা', 'the', 'a', 'an', 'is', 'my', 'of', 'to', 'please', 'plz']);

const SUFFIXES = ['গুলোর', 'গুলোকে', 'গুলো', 'গুলি', 'দের', 'েরা', 'ের', 'কে', 'তে', 'রা', 'টির', 'টার', 'টা', 'টি', 'র', 'ে'];

/** Light stemming: remove one common case or plural ending. Not a full stemmer; it only needs to make "অর্ডারটা", "অর্ডারের" and "অর্ডার" meet. */
export function stem(token) {
  if (/^[a-z0-9]+$/.test(token) || token.length < 4) return token;
  for (const s of SUFFIXES) if (token.length - s.length >= 3 && token.endsWith(s)) return token.slice(0, -s.length);
  return token;
}

export const contentTokens = (text) => tokenize(text).filter((t) => !STOPWORDS.has(t)).map(stem);

/**
 * Spoken variants and common speech-recognition spellings folded to one standard form before intent matching.
 * Only forms that are widely heard in everyday Bangladeshi speech are listed. A native speaker must review and extend this table (docs/phase-6/bangla-review.md).
 */
export const VARIANT_FORMS = Object.freeze({
  'পাইছি': 'পেয়েছি', 'পাইসি': 'পেয়েছি', 'পাই নাই': 'পাইনি', 'পাইনাই': 'পাইনি', 'পামু': 'পাব', 'পাইমু': 'পাব', 'আইসে': 'এসেছে', 'আইছে': 'এসেছে', 'আইসেনি': 'আসেনি', 'আইব': 'আসবে', 'আইবো': 'আসবে',
  'পাঠাইছেন': 'পাঠিয়েছেন', 'পাঠাইসেন': 'পাঠিয়েছেন', 'পাঠাইছো': 'পাঠিয়েছেন', 'কইতেছেন': 'বলছেন', 'কইছেন': 'বলেছেন', 'কিতা': 'কী', 'কিডা': 'কী', 'ক্যান': 'কেন', 'ক্যামনে': 'কীভাবে',
  'কদিন': 'কত দিন', 'কবে': 'কবে', 'দিমু': 'দেব', 'দিতাছি': 'দিচ্ছি', 'করুম': 'করব', 'কইরা': 'করে', 'দিয়া': 'দিয়ে', 'লইয়া': 'নিয়ে', 'গেছে': 'গেছে', 'হইছে': 'হয়েছে', 'হইসে': 'হয়েছে', 'হয় নাই': 'হয়নি', 'হয়নাই': 'হয়নি',
  'নাম্বার': 'নম্বর', 'নাম্বর': 'নম্বর', 'অর্ডার': 'অর্ডার', 'অরডার': 'অর্ডার', 'অড়ার': 'অর্ডার', 'ডেলিভারি': 'ডেলিভারি', 'ডেলিভেরি': 'ডেলিভারি', 'ডেলিবারি': 'ডেলিভারি', 'ডেলিভারী': 'ডেলিভারি',
  'পেমেন্ট': 'পেমেন্ট', 'পেমেন্ত': 'পেমেন্ট', 'পেইমেন্ট': 'পেমেন্ট', 'টাকাপয়সা': 'টাকা', 'কাস্টমারকেয়ার': 'কাস্টমার কেয়ার', 'কাস্টমার-কেয়ার': 'কাস্টমার কেয়ার',
  'ক্যান্সেল': 'বাতিল', 'ক্যানসেল': 'বাতিল', 'কেন্সেল': 'বাতিল', 'cancel': 'বাতিল', 'cancellation': 'বাতিল', 'refund': 'ফেরত', 'রিফান্ড': 'ফেরত', 'রিটার্ন': 'ফেরত', 'return': 'ফেরত',
  'status': 'অবস্থা', 'স্ট্যাটাস': 'অবস্থা', 'ষ্ট্যাটাস': 'অবস্থা', 'order': 'অর্ডার', 'delivery': 'ডেলিভারি', 'payment': 'পেমেন্ট', 'agent': 'প্রতিনিধি', 'এজেন্ট': 'প্রতিনিধি', 'callback': 'কলব্যাক', 'ব্যাক': 'ব্যাক',
  'yes': 'হ্যাঁ', 'yeah': 'হ্যাঁ', 'ok': 'ঠিক আছে', 'okay': 'ঠিক আছে', 'no': 'না', 'nope': 'না', 'thanks': 'ধন্যবাদ', 'thank you': 'ধন্যবাদ', 'bye': 'বিদায়', 'hello': 'হ্যালো', 'hi': 'হ্যালো', 'help': 'সাহায্য', 'complaint': 'অভিযোগ', 'problem': 'সমস্যা',
});

/** Fold spoken variants and English words to the standard form. Longest phrases first so "পাই নাই" is read as one phrase. */
export function foldVariants(text) {
  let t = normalizeBangla(text);
  const keys = Object.keys(VARIANT_FORMS).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    if (k === VARIANT_FORMS[k]) continue;
    const key = normalizeBangla(k);
    if (!key) continue;
    t = t.replace(new RegExp(`(^| )${key}(?= |$)`, 'g'), (m, lead) => `${lead}${VARIANT_FORMS[k]}`);
  }
  return t.replace(/\s+/g, ' ').trim();
}

// ---- digits spoken one by one ("এক দুই তিন চার"), as Bangla numerals, as English digits or as English words

const UNIT_WORDS = {
  0: ['শূন্য', 'শুন্য', 'জিরো', 'zero'], 1: ['এক', 'one', 'ওয়ান'], 2: ['দুই', 'দুই', 'দু', 'টু', 'two'], 3: ['তিন', 'থ্রি', 'three'], 4: ['চার', 'ফোর', 'four'],
  5: ['পাঁচ', 'পাচ', 'ফাইভ', 'five'], 6: ['ছয়', 'ছয়', 'ছয়', 'সিক্স', 'six'], 7: ['সাত', 'সেভেন', 'seven'], 8: ['আট', 'এইট', 'eight'], 9: ['নয়', 'নাইন', 'nine'],
};
const DIGIT_WORD = new Map();
for (const [d, words] of Object.entries(UNIT_WORDS)) for (const w of words) DIGIT_WORD.set(normalizeBangla(w), d);

// Two-digit words (ten to ninety-nine), used when someone says an order number as pairs: "বারো চৌত্রিশ" is 12 34.
const TWO_DIGIT_WORDS = ['দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'ঊনিশ', 'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আটাশ', 'ঊনত্রিশ', 'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'ঊনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'ঊনপঞ্চাশ', 'পঞ্চাশ', 'একান্ন', 'বাহান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'ঊনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছিয়াষট্টি', 'সাতষট্টি', 'আটষট্টি', 'ঊনসত্তর', 'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'ঊনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'অষ্টাশি', 'ঊননব্বই', 'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই'];
const PAIR_WORD = new Map(TWO_DIGIT_WORDS.map((w, i) => [normalizeBangla(w), String(i + 10)]));
const REPEAT_WORDS = new Set(['ডাবল', 'double']);

/**
 * Digits found in what a customer said. Handles "১২৩৪", "1234", "এক দুই তিন চার", "বারো চৌত্রিশ" and "ডাবল সাত".
 * @returns {{ digits: string, tokens: number }}
 */
export function parseSpokenDigits(text) {
  const tokens = normalizeBangla(text).split(' ').filter(Boolean);
  let out = ''; let used = 0; let repeat = false;
  for (const tok of tokens) {
    if (REPEAT_WORDS.has(tok)) { repeat = true; continue; }
    let piece = null;
    if (/^[0-9]+$/.test(tok)) piece = tok;
    else if (DIGIT_WORD.has(tok)) piece = DIGIT_WORD.get(tok);
    else if (PAIR_WORD.has(tok)) piece = PAIR_WORD.get(tok);
    if (piece === null) { repeat = false; continue; }
    out += repeat ? piece + piece : piece; used += 1; repeat = false;
  }
  return { digits: out, tokens: used };
}

/** Share of letters that are Bangla script (Latin brand names and digits are ignored). */
export function banglaShare(text) {
  const letters = [...String(text ?? '')].filter((c) => /\p{L}/u.test(c));
  if (!letters.length) return 1;
  return letters.filter((c) => /[\u0980-\u09FF]/.test(c)).length / letters.length;
}

/** Cut text to a maximum number of characters at a sentence end where possible. */
export function clip(text, max) {
  const t = String(text ?? '');
  if (t.length <= max) return t;
  const cut = t.slice(0, max); const end = Math.max(cut.lastIndexOf('।'), cut.lastIndexOf('?'), cut.lastIndexOf('.'));
  return (end > max * 0.5 ? cut.slice(0, end + 1) : cut).trim();
}
