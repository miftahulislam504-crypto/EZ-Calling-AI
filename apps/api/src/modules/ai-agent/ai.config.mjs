// Configuration of the AI voice agent (plan sections 5.4 and 15.2): thresholds that decide when it must ask again or hand over, limits that bound one
// conversation and one day, the rates used to estimate cost, and the retention of what it records. Every change is a new immutable version, and a
// conversation keeps the version it started with (plan decision 9: running calls use a predictable snapshot).

import { AppError } from '../../common/platform.mjs';

export const AI_DEFAULTS = Object.freeze({
  language: 'bn',
  voice: 'bn-standard-female',
  thresholds: { minSttConfidence: 0.55, minIntentConfidence: 0.5, maxClarifications: 2, maxSilences: 2, maxIdentityAttempts: 2, identityDigits: 4, minKnowledgeScore: 0.34, listenSeconds: 8, listenMaxSeconds: 20 },
  limits: { maxTurns: 8, maxSeconds: 180, maxCostMinor: 2000, maxConcurrent: 5, dailyBudgetMinor: 100000, maxReplyChars: 420 },
  // Estimates in minor units (paisa) until the provider invoice is reconciled (plan section 14)
  rates: { sttPerMinuteMinor: 60, ttsPerThousandCharsMinor: 250, llmPerThousandInputTokensMinor: 20, llmPerThousandOutputTokensMinor: 60 },
  retention: { transcriptDays: 30, summaryDays: 365 },
});

/** Field rules: [min, max, integer]. Anything outside is refused; unknown fields are refused. */
const RULES = {
  thresholds: { minSttConfidence: [0.2, 0.95, false], minIntentConfidence: [0.2, 0.95, false], maxClarifications: [1, 4, true], maxSilences: [1, 4, true], maxIdentityAttempts: [1, 3, true], identityDigits: [4, 6, true], minKnowledgeScore: [0.2, 0.9, false], listenSeconds: [4, 15, true], listenMaxSeconds: [8, 40, true] },
  limits: { maxTurns: [2, 20, true], maxSeconds: [30, 600, true], maxCostMinor: [100, 100000, true], maxConcurrent: [1, 100, true], dailyBudgetMinor: [1000, 100000000, true], maxReplyChars: [120, 600, true] },
  rates: { sttPerMinuteMinor: [0, 100000, true], ttsPerThousandCharsMinor: [0, 100000, true], llmPerThousandInputTokensMinor: [0, 100000, true], llmPerThousandOutputTokensMinor: [0, 100000, true] },
  retention: { transcriptDays: [1, 365, true], summaryDays: [7, 1095, true] },
};
const VOICES = ['bn-standard-female', 'bn-standard-male'];

/** Merge a patch into a config and check every value. Returns a new config; throws a validation error listing every problem. */
export function mergeConfig(base, patch = {}) {
  const next = structuredClone(base);
  const details = [];
  for (const [group, fields] of Object.entries(patch)) {
    if (group === 'voice') { if (!VOICES.includes(fields)) details.push({ path: 'voice', message: `must be one of: ${VOICES.join(', ')}` }); else next.voice = fields; continue; }
    if (group === 'language') { if (fields !== 'bn') details.push({ path: 'language', message: 'The AI agent speaks Bangla only' }); continue; }
    const rules = RULES[group];
    if (!rules || typeof fields !== 'object' || fields === null) { details.push({ path: group, message: 'is not a setting' }); continue; }
    for (const [key, value] of Object.entries(fields)) {
      const rule = rules[key];
      if (!rule) { details.push({ path: `${group}.${key}`, message: 'is not a setting' }); continue; }
      const [min, max, integer] = rule;
      if (typeof value !== 'number' || !Number.isFinite(value) || (integer && !Number.isInteger(value)) || value < min || value > max) { details.push({ path: `${group}.${key}`, message: `must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}` }); continue; }
      next[group][key] = value;
    }
  }
  if (next.thresholds.listenMaxSeconds < next.thresholds.listenSeconds) details.push({ path: 'thresholds.listenMaxSeconds', message: 'must not be smaller than listenSeconds' });
  if (details.length) throw new AppError('VALIDATION_FAILED', undefined, { details });
  return next;
}

/** Estimated cost in minor units for a usage counter set. Fractions round up so a tiny conversation is never free by rounding. */
export function costOf(usage, rates) {
  const u = { llmInput: 0, llmOutput: 0, sttSeconds: 0, ttsCharacters: 0, ...usage };
  const parts = {
    llm_input_tokens: (u.llmInput / 1000) * rates.llmPerThousandInputTokensMinor,
    llm_output_tokens: (u.llmOutput / 1000) * rates.llmPerThousandOutputTokensMinor,
    stt_seconds: (u.sttSeconds / 60) * rates.sttPerMinuteMinor,
    tts_characters: (u.ttsCharacters / 1000) * rates.ttsPerThousandCharsMinor,
  };
  const minor = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v > 0 ? Math.ceil(v) : 0]));
  return { parts: minor, total: Object.values(minor).reduce((a, b) => a + b, 0) };
}
