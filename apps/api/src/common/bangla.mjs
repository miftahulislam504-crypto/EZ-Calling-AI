// Spoken Bangla helpers for the voice prompts (docs/phase-0/bangla-prompt-pack.md). Numbers are spoken as words so text-to-speech does not
// have to guess how to read digits. A native Bangla speaker must review these words together with the prompt pack before production use.

const WORDS_0_99 = [
  'শূন্য', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়', 'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'ঊনিশ',
  'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আটাশ', 'ঊনত্রিশ', 'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'ঊনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'ঊনপঞ্চাশ',
  'পঞ্চাশ', 'একান্ন', 'বাহান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'ঊনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছিয়াষট্টি', 'সাতষট্টি', 'আটষট্টি', 'ঊনসত্তর',
  'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'ঊনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'অষ্টাশি', 'ঊননব্বই',
  'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই',
];
const HUNDREDS = ['', 'একশো', 'দুইশো', 'তিনশো', 'চারশো', 'পাঁচশো', 'ছয়শো', 'সাতশো', 'আটশো', 'নয়শো'];
const CURRENCY_WORDS = Object.freeze({ BDT: 'টাকা', USD: 'ডলার', EUR: 'ইউরো', GBP: 'পাউন্ড', INR: 'রুপি' });

const below1000 = (n) => [HUNDREDS[Math.floor(n / 100)], n % 100 ? WORDS_0_99[n % 100] : ''].filter(Boolean).join(' ');

/** Integer 0 to 999,999,999,999 as Bangla words, using the Bangla grouping (hazar, lakh, koti). */
export function numberToBanglaWords(value) {
  const n = Math.trunc(Number(value));
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1e12) throw new RangeError('number out of range for spoken Bangla');
  if (n === 0) return WORDS_0_99[0];
  const crore = Math.floor(n / 1e7); const lakh = Math.floor((n % 1e7) / 1e5); const thousand = Math.floor((n % 1e5) / 1e3); const rest = n % 1e3;
  return [crore ? `${numberToBanglaWords(crore)} কোটি` : '', lakh ? `${WORDS_0_99[lakh]} লাখ` : '', thousand ? `${WORDS_0_99[thousand]} হাজার` : '', rest ? below1000(rest) : ''].filter(Boolean).join(' ');
}

/** Digits read one by one, separated so each is spoken clearly: "10001" becomes "এক, শূন্য, শূন্য, শূন্য, এক". */
export const digitsToBangla = (digits) => [...String(digits).replace(/\D/g, '')].map((d) => WORDS_0_99[Number(d)]).join(', ');

/** Short spoken order reference from an external order id. Long references are shortened to their last six digits. Returns '' when there are no digits. */
export function spokenOrderNumber(externalId) {
  const digits = String(externalId).replace(/\D/g, '');
  return digits ? digitsToBangla(digits.length > 8 ? digits.slice(-6) : digits) : '';
}

/** An amount in minor units (paisa) as spoken words with the currency word: "এক হাজার দুইশো টাকা". */
export function spokenAmount(minor, currency = 'BDT') {
  const total = Math.max(Math.round(Number(minor)), 0);
  const major = Math.floor(total / 100); const sub = total % 100;
  const unit = CURRENCY_WORDS[String(currency).toUpperCase()] ?? String(currency).toUpperCase();
  const base = `${numberToBanglaWords(major)} ${unit}`;
  return sub ? `${base} ${WORDS_0_99[sub]} ${unit === 'টাকা' ? 'পয়সা' : 'সেন্ট'}` : base;
}

const countWord = (n) => `${numberToBanglaWords(n)}টি`;

/** One or two items are named with their quantity; more than two are counted ("চারটি পণ্য"). */
export function spokenItemSummary(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return 'পণ্য';
  if (list.length <= 2) return list.map((i) => `${i.name} ${countWord(i.quantity)}`).join(' এবং ');
  return `${countWord(list.length)} পণ্য`;
}
