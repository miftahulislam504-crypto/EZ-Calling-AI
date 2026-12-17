// Provider capability keys (plan section 6.2). The registry is used to choose a provider
// for a given workflow; Phase 3 adapters must declare every key explicitly.

export const CAPABILITY_KEYS = Object.freeze([
  'supportsDtmf',
  'supportsTts',
  'supportsAudioPlayback',
  'supportsTransfer',
  'supportsMediaStreaming',
  'supportsRecording',
  'supportsCallerIdSelection',
]);

/**
 * Build a validated capability profile. Every key must be declared as a boolean so that
 * "not tested" can never be confused with "not supported".
 * @param {Record<string, boolean>} declared
 * @returns {Readonly<Record<string, boolean>>}
 */
export function createCapabilityProfile(declared) {
  if (declared === null || typeof declared !== 'object') {
    throw new TypeError('Capability profile must be an object.');
  }
  for (const key of Object.keys(declared)) {
    if (!CAPABILITY_KEYS.includes(key)) {
      throw new Error(`Unknown capability "${key}".`);
    }
  }
  const profile = {};
  for (const key of CAPABILITY_KEYS) {
    if (typeof declared[key] !== 'boolean') {
      throw new Error(`Capability "${key}" must be declared as true or false.`);
    }
    profile[key] = declared[key];
  }
  return Object.freeze(profile);
}

/**
 * @param {Readonly<Record<string, boolean>>} profile
 * @param {string[]} required
 */
export function supportsAll(profile, required) {
  return required.every((key) => profile[key] === true);
}
