// Phone normalization to E.164 (plan section 4.4). Bangladesh is the primary market.

const BD_MOBILE = /^1[3-9]\d{8}$/; // national significant number after country code 880
const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * @typedef {{ valid: true, e164: string, country: string | null, kind: 'mobile' | 'other' }
 *   | { valid: false, reason: 'empty' | 'invalid_characters' | 'invalid_length' | 'not_bd_mobile' | 'invalid_e164' }} PhoneResult
 */

/**
 * Normalize a phone number to E.164.
 * Accepts: 01712345678, 8801712345678, +8801712345678, +880 1712-345678, 008801712345678, other +CC numbers.
 * @param {unknown} input
 * @param {{ defaultCountry?: 'BD' }} [options]
 * @returns {PhoneResult}
 */
export function normalizePhone(input, options = {}) {
  const defaultCountry = options.defaultCountry ?? 'BD';
  if (typeof input !== 'string' || input.trim() === '') return { valid: false, reason: 'empty' };
  const raw = input.trim();
  if (!/^[+\d\s().-]+$/.test(raw)) return { valid: false, reason: 'invalid_characters' };
  let digits = raw.replace(/[^\d]/g, '');
  const hasPlus = raw.startsWith('+');
  if (!hasPlus && digits.startsWith('00')) digits = digits.slice(2);
  else if (!hasPlus && defaultCountry === 'BD' && digits.startsWith('0')) digits = `880${digits.slice(1)}`;
  else if (!hasPlus && defaultCountry === 'BD' && digits.length === 10 && digits.startsWith('1')) digits = `880${digits}`;
  const e164 = `+${digits}`;
  if (!E164.test(e164)) return { valid: false, reason: digits.length < 8 || digits.length > 15 ? 'invalid_length' : 'invalid_e164' };
  if (digits.startsWith('880')) {
    return BD_MOBILE.test(digits.slice(3)) ? { valid: true, e164, country: 'BD', kind: 'mobile' } : { valid: false, reason: 'not_bd_mobile' };
  }
  return { valid: true, e164, country: null, kind: 'other' };
}

/** Mask a phone number for logs and UI lists: keeps the country prefix and the last 3 digits. */
export function maskPhone(e164) {
  if (typeof e164 !== 'string' || !E164.test(e164)) return '[invalid-phone]';
  const keepHead = e164.startsWith('+880') ? 5 : 3;
  return `${e164.slice(0, keepHead)}${'*'.repeat(Math.max(e164.length - keepHead - 3, 1))}${e164.slice(-3)}`;
}
