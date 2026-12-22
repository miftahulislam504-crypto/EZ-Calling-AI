// Language catalog (plan sections 1, 5.5 and 20 Phase 8: "regional language support"). The catalog is data: adding a variety is one entry here plus a prompt pack.
//
// Honest limits, stated once so the screens and documents can repeat them:
//  - A regional variety is written in Bangla script. No text-to-speech or speech recognition provider offers a dedicated voice for these varieties,
//    so the platform asks the standard Bangla voice to read the regional wording. The words are regional; the pronunciation is not.
//  - Every wording in a regional pack is a draft written without a native speaker. A workspace must record a named review before the language is used in live calls.
//  - The AI assistant is Bangla only (owner instruction: AI training in Bangla). A call in another language skips the assistant and follows the keypad menu.

/** @typedef {{ code: string, label: string, nativeName: string, kind: 'standard' | 'regional', script: 'bengali' | 'latin', speechLocale: string, recognitionLocale: string,
 *   spokenNumbers: 'bn' | 'en', fallback: string | null, ai: boolean, region: string, builtIn: boolean, reviewRequiredForLive: boolean, note: string }} LanguageDef */

/** @type {readonly LanguageDef[]} */
export const LANGUAGES = Object.freeze([
  { code: 'bn', label: 'Bangla', nativeName: 'বাংলা', kind: 'standard', script: 'bengali', speechLocale: 'bn-BD', recognitionLocale: 'bn-BD', spokenNumbers: 'bn', fallback: null, ai: true, region: 'Bangladesh', builtIn: true, reviewRequiredForLive: false,
    note: 'The default language of the platform. Wording still needs a native speaker review (Phase 0 and Phase 3 notes).' },
  { code: 'en', label: 'English', nativeName: 'English', kind: 'standard', script: 'latin', speechLocale: 'en-GB', recognitionLocale: 'en-GB', spokenNumbers: 'en', fallback: 'bn', ai: false, region: 'Worldwide', builtIn: true, reviewRequiredForLive: false,
    note: 'For customers who ask for English. The AI assistant does not speak English; the keypad menu is used.' },
  { code: 'syl', label: 'Sylheti', nativeName: 'সিলেটি', kind: 'regional', script: 'bengali', speechLocale: 'bn-BD', recognitionLocale: 'bn-BD', spokenNumbers: 'bn', fallback: 'bn', ai: false, region: 'Sylhet division', builtIn: false, reviewRequiredForLive: true,
    note: 'Wording is Sylheti written in Bangla script. It is read by the standard Bangla voice. Draft: needs a native Sylheti speaker before live use.' },
  { code: 'ctg', label: 'Chittagonian', nativeName: 'চাটগাঁইয়া', kind: 'regional', script: 'bengali', speechLocale: 'bn-BD', recognitionLocale: 'bn-BD', spokenNumbers: 'bn', fallback: 'bn', ai: false, region: 'Chattogram division', builtIn: false, reviewRequiredForLive: true,
    note: 'Wording is Chittagonian written in Bangla script. It is read by the standard Bangla voice. Draft: needs a native speaker before live use.' },
  { code: 'rkt', label: 'Rangpuri', nativeName: 'রংপুরী', kind: 'regional', script: 'bengali', speechLocale: 'bn-BD', recognitionLocale: 'bn-BD', spokenNumbers: 'bn', fallback: 'bn', ai: false, region: 'Rangpur division', builtIn: false, reviewRequiredForLive: true,
    note: 'Wording is Rangpuri written in Bangla script. It is read by the standard Bangla voice. Draft: needs a native speaker before live use.' },
]);

export const LANGUAGE_CODES = Object.freeze(LANGUAGES.map((l) => l.code));
export const DEFAULT_LANGUAGE = 'bn';
export const languageByCode = (code) => LANGUAGES.find((l) => l.code === code) ?? null;
export const isLanguageCode = (code) => LANGUAGE_CODES.includes(code);

/** The language itself, then each fallback in turn: ['syl', 'bn']. Never loops. */
export function fallbackChain(code) {
  const out = []; let cur = languageByCode(code);
  while (cur && !out.includes(cur.code)) { out.push(cur.code); cur = cur.fallback ? languageByCode(cur.fallback) : null; }
  return out;
}

/** A workspace language has been written by the platform (needs_review) or checked by a named person of the workspace (reviewed). */
export const LANGUAGE_REVIEW_STATES = Object.freeze(['not_required', 'needs_review', 'reviewed']);
export const LANGUAGE_LIMITS = Object.freeze({ reviewerNameMax: 80, noteMax: 300, translationMax: 600, maxEnabled: 8 });

/** What the platform says in its own voice when a workflow has no wording for the moment, per language (wrong key, silence, goodbye, no agent). */
export const SYSTEM_LINE_KEYS = Object.freeze(['invalid_input', 'no_input', 'goodbye', 'transfer_failed']);

/**
 * Which language a call is spoken in. The customer's language first, then its fallbacks, then the workspace default, then Bangla.
 * A language is skipped when the workspace has not enabled it or, for a live call, when it needs a review that has not been recorded.
 * @param {{ requested?: string | null, enabled: string[], defaultLanguage?: string, live: boolean, reviewed: string[] }} input
 * @returns {{ language: string, requested: string | null, reason: 'requested' | 'fallback' | 'default', skipped: { code: string, why: 'not_enabled' | 'needs_review' }[] }}
 */
export function resolveLanguage({ requested = null, enabled, defaultLanguage = DEFAULT_LANGUAGE, live, reviewed }) {
  const skipped = [];
  const usable = (code) => {
    const def = languageByCode(code);
    if (!def) return false;
    if (!enabled.includes(code)) { skipped.push({ code, why: 'not_enabled' }); return false; }
    if (live && def.reviewRequiredForLive && !reviewed.includes(code)) { skipped.push({ code, why: 'needs_review' }); return false; }
    return true;
  };
  const want = requested && languageByCode(requested) ? requested : null;
  if (want) for (const code of fallbackChain(want)) if (usable(code)) return { language: code, requested: want, reason: code === want ? 'requested' : 'fallback', skipped };
  for (const code of [...fallbackChain(defaultLanguage), DEFAULT_LANGUAGE]) if (usable(code) || code === DEFAULT_LANGUAGE) return { language: code, requested: want, reason: 'default', skipped };
  return { language: DEFAULT_LANGUAGE, requested: want, reason: 'default', skipped };
}
