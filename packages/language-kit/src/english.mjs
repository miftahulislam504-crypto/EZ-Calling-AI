// Spoken English for prompts: numbers as words, order references digit by digit, amounts, item summaries and clock times. Pure, no I/O.

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
export const MONTHS_EN = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);

const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`);
const below1000 = (n) => (n < 100 ? below100(n) : `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${below100(n % 100)}` : ''}`);

/** 1200 becomes "one thousand two hundred". Whole numbers from 0 to under one trillion. */
export function numberToEnglishWords(value) {
  const n = Math.trunc(Number(value));
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1e12) throw new RangeError('number out of range for spoken English');
  if (n === 0) return 'zero';
  const parts = [[Math.floor(n / 1e9), 'billion'], [Math.floor((n % 1e9) / 1e6), 'million'], [Math.floor((n % 1e6) / 1e3), 'thousand'], [n % 1e3, '']];
  return parts.filter(([q]) => /** @type {number} */ (q) > 0).map(([q, unit]) => `${below1000(q)}${unit ? ` ${unit}` : ''}`).join(' ');
}

/** Digits read one by one so each is clear: "10001" becomes "one, zero, zero, zero, one". */
export const digitsToEnglish = (digits) => [...String(digits).replace(/\D/g, '')].map((d) => ONES[Number(d)]).join(', ');

/** Long references are shortened to their last six digits, like the Bangla form. Returns '' when there are no digits. */
export function spokenOrderNumberEn(externalId) {
  const digits = String(externalId).replace(/\D/g, '');
  return digits ? digitsToEnglish(digits.length > 8 ? digits.slice(-6) : digits) : '';
}

const CURRENCY_EN = Object.freeze({ BDT: ['taka', 'paisa'], USD: ['dollars', 'cents'], EUR: ['euros', 'cents'], GBP: ['pounds', 'pence'], INR: ['rupees', 'paise'] });

/** An amount in minor units as words: "one thousand two hundred taka". */
export function spokenAmountEn(minor, currency = 'BDT') {
  const total = Math.max(Math.round(Number(minor)), 0);
  const major = Math.floor(total / 100); const sub = total % 100;
  const [unit, subUnit] = CURRENCY_EN[String(currency).toUpperCase()] ?? [String(currency).toUpperCase(), 'hundredths'];
  const base = `${numberToEnglishWords(major)} ${unit}`;
  return sub ? `${base} and ${numberToEnglishWords(sub)} ${subUnit}` : base;
}

/** One or two items are named with their quantity; more than two are counted ("four items"). */
export function spokenItemSummaryEn(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return 'items';
  if (list.length <= 2) return list.map((i) => `${numberToEnglishWords(i.quantity)} of ${i.name}`).join(' and ');
  return `${numberToEnglishWords(list.length)} items`;
}

/** "3 PM" or "9:30 AM". */
export function spokenTimeEn(hour, minute) {
  const h12 = hour % 12 || 12;
  return `${h12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'AM' : 'PM'}`;
}
