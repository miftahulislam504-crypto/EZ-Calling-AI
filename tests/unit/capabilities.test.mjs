import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPABILITY_KEYS, createCapabilityProfile, supportsAll } from '../../packages/provider-sdk/src/capabilities.mjs';

const full = Object.fromEntries(CAPABILITY_KEYS.map((k) => [k, true]));

test('capability keys match the plan section 6.2', () => {
  assert.deepEqual([...CAPABILITY_KEYS].sort(), [
    'supportsAudioPlayback', 'supportsCallerIdSelection', 'supportsDtmf', 'supportsMediaStreaming',
    'supportsRecording', 'supportsTransfer', 'supportsTts',
  ]);
});

test('profile requires every key to be an explicit boolean', () => {
  const partial = { ...full };
  delete partial.supportsTts;
  assert.throws(() => createCapabilityProfile(partial), /supportsTts/);
  assert.throws(() => createCapabilityProfile({ ...full, supportsDtmf: 'yes' }), /supportsDtmf/);
  assert.throws(() => createCapabilityProfile({ ...full, extra: true }), /Unknown capability/);
});

test('profile is frozen and supportsAll checks required keys', () => {
  const profile = createCapabilityProfile({ ...full, supportsMediaStreaming: false });
  assert.ok(Object.isFrozen(profile));
  assert.equal(supportsAll(profile, ['supportsDtmf', 'supportsTransfer']), true);
  assert.equal(supportsAll(profile, ['supportsDtmf', 'supportsMediaStreaming']), false);
});
