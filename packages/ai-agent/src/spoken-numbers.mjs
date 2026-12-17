// Numbers inside an answer are spoken as Bangla words so text to speech does not have to guess how to read digits. Short numbers (amounts, counts)
// become words; long ones (order numbers, phone numbers) are read digit by digit. The words mirror apps/api/src/common/bangla.mjs, which the voice prompts use.

const W = [
  'শূন্য', 'এক', 'দুই', 'তিন', 'চার', 'পাঁচ', 'ছয়', 'সাত', 'আট', 'নয়', 'দশ', 'এগারো', 'বারো', 'তেরো', 'চৌদ্দ', 'পনেরো', 'ষোলো', 'সতেরো', 'আঠারো', 'ঊনিশ',
  'বিশ', 'একুশ', 'বাইশ', 'তেইশ', 'চব্বিশ', 'পঁচিশ', 'ছাব্বিশ', 'সাতাশ', 'আটাশ', 'ঊনত্রিশ', 'ত্রিশ', 'একত্রিশ', 'বত্রিশ', 'তেত্রিশ', 'চৌত্রিশ', 'পঁয়ত্রিশ', 'ছত্রিশ', 'সাঁইত্রিশ', 'আটত্রিশ', 'ঊনচল্লিশ',
  'চল্লিশ', 'একচল্লিশ', 'বিয়াল্লিশ', 'তেতাল্লিশ', 'চুয়াল্লিশ', 'পঁয়তাল্লিশ', 'ছেচল্লিশ', 'সাতচল্লিশ', 'আটচল্লিশ', 'ঊনপঞ্চাশ', 'পঞ্চাশ', 'একান্ন', 'বাহান্ন', 'তিপ্পান্ন', 'চুয়ান্ন', 'পঞ্চান্ন', 'ছাপ্পান্ন', 'সাতান্ন', 'আটান্ন', 'ঊনষাট',
  'ষাট', 'একষট্টি', 'বাষট্টি', 'তেষট্টি', 'চৌষট্টি', 'পঁয়ষট্টি', 'ছিয়াষট্টি', 'সাতষট্টি', 'আটষট্টি', 'ঊনসত্তর', 'সত্তর', 'একাত্তর', 'বাহাত্তর', 'তিয়াত্তর', 'চুয়াত্তর', 'পঁচাত্তর', 'ছিয়াত্তর', 'সাতাত্তর', 'আটাত্তর', 'ঊনআশি',
  'আশি', 'একাশি', 'বিরাশি', 'তিরাশি', 'চুরাশি', 'পঁচাশি', 'ছিয়াশি', 'সাতাশি', 'অষ্টাশি', 'ঊননব্বই', 'নব্বই', 'একানব্বই', 'বিরানব্বই', 'তিরানব্বই', 'চুরানব্বই', 'পঁচানব্বই', 'ছিয়ানব্বই', 'সাতানব্বই', 'আটানব্বই', 'নিরানব্বই',
];
const H = ['', 'একশো', 'দুইশো', 'তিনশো', 'চারশো', 'পাঁচশো', 'ছয়শো', 'সাতশো', 'আটশো', 'নয়শো'];
const below1000 = (n) => [H[Math.floor(n / 100)], n % 100 ? W[n % 100] : ''].filter(Boolean).join(' ');

export function numberToWords(value) {
  const n = Math.trunc(Number(value));
  if (!Number.isSafeInteger(n) || n < 0 || n >= 1e12) return String(value);
  if (n === 0) return W[0];
  const crore = Math.floor(n / 1e7); const lakh = Math.floor((n % 1e7) / 1e5); const thousand = Math.floor((n % 1e5) / 1e3); const rest = n % 1e3;
  return [crore ? `${numberToWords(crore)} কোটি` : '', lakh ? `${W[lakh]} লাখ` : '', thousand ? `${W[thousand]} হাজার` : '', rest ? below1000(rest) : ''].filter(Boolean).join(' ');
}
export const digitsToWords = (digits) => [...String(digits).replace(/\D/g, '')].map((d) => W[Number(d)]).join(', ');

/**
 * Replace every number in a reply with its spoken form. A number marked with a hash (an order number such as #10001) and any number with a leading zero or
 * more than nine digits (a phone number) is read digit by digit; every other number is an amount or a count and is read as words.
 */
export function speakNumbers(text) {
  return String(text ?? '').replace(/#\d+|\d[\d,]*(?:\.\d+)?/g, (raw) => {
    if (raw.startsWith('#')) return digitsToWords(raw.slice(1));
    const clean = raw.replace(/,/g, '');
    if (clean.includes('.')) { const [i, f] = clean.split('.'); return `${numberToWords(i)} দশমিক ${digitsToWords(f)}`; }
    if (clean.length <= 9 && !(clean.length > 1 && clean.startsWith('0'))) return numberToWords(clean);
    return digitsToWords(clean);
  });
}
