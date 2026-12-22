import { DEFAULT_GREETING, languageByCode, languageKit } from './platform.mjs';
import { spokenAmount, spokenItemSummary, spokenOrderNumber } from './bangla.mjs';

// What a call says in each language: the spoken order values, the greeting and the speech code a provider is given.
// Bangla and the regional varieties (written in Bangla script) share the Bangla number words; English has its own.

/** The short code a voice provider is asked to speak: regional varieties are read by the standard Bangla voice. */
export const speechCodeOf = (language) => String(languageByCode(language)?.speechLocale ?? 'bn-BD').split('-')[0];

/** 'bn' or 'en': which number words a language speaks with. */
export const numberingOf = (language) => languageByCode(language)?.spokenNumbers ?? 'bn';

/** The three values a prompt needs from an order, spoken in the language. */
export function spokenOrderValues(language, order) {
  if (numberingOf(language) === 'en') return { order_number: languageKit.spokenOrderNumberEn(order.external_order_id), item_summary: languageKit.spokenItemSummaryEn(order.items), total_amount: languageKit.spokenAmountEn(Number(order.total_minor), order.currency) };
  return { order_number: spokenOrderNumber(order.external_order_id), item_summary: spokenItemSummary(order.items), total_amount: spokenAmount(Number(order.total_minor), order.currency) };
}

/** A campaign that still holds the Bangla default greeting gets the greeting of the call's language; a greeting someone wrote is kept. */
export function greetingFor(language, configured) {
  const g = typeof configured === 'string' ? configured.trim() : '';
  if (g && g !== DEFAULT_GREETING) return g;
  return languageKit.GREETINGS[language] ?? DEFAULT_GREETING;
}
