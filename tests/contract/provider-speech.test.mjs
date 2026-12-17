// Phase 6: listening. The `listen` instruction and the speech events are part of the provider contract. Adapters that cannot hear say so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { INSTRUCTION_TYPES, NORMALIZED_EVENT_TYPES, checkInstructions, checkNormalizedEvent, speechInputOf } from '../../packages/provider-sdk/src/index.mjs';
import { createSandboxAdapter } from '../../packages/provider-sdk/src/adapters/sandbox.mjs';

test('listen is an instruction and speech.collected and speech.timeout are events', () => {
  assert.ok(INSTRUCTION_TYPES.includes('listen')); assert.ok(NORMALIZED_EVENT_TYPES.includes('speech.collected')); assert.ok(NORMALIZED_EVENT_TYPES.includes('speech.timeout'));
});

test('a listen instruction needs a timeout and a maximum that is not smaller', () => {
  assert.deepEqual(checkInstructions([{ type: 'say', text: 'বলুন', language: 'bn' }, { type: 'listen', timeoutSeconds: 8, maxSeconds: 20 }]), []);
  assert.notDeepEqual(checkInstructions([{ type: 'listen', timeoutSeconds: 8 }]), []);
  assert.notDeepEqual(checkInstructions([{ type: 'listen', timeoutSeconds: 8, maxSeconds: 4 }]), []);
});

test('how an adapter can hear is declared; an adapter that does not say hears only the keypad', () => {
  assert.equal(speechInputOf({ speechInput: 'transcript' }), 'transcript');
  assert.equal(speechInputOf({ speechInput: 'stream' }), 'stream');
  assert.equal(speechInputOf({}), 'none'); assert.equal(speechInputOf({ speechInput: 'telepathy' }), 'none'); assert.equal(speechInputOf(null), 'none');
});

test('the sandbox hears one turn at a time: scripted sentences come back as speech.collected, then silence as speech.timeout', async () => {
  const clock = { nowMs: () => Date.parse('2026-12-01T10:00:00Z') };
  const seen = [];
  const adapter = createSandboxAdapter({
    webhookSecrets: ['whsec_x'], clock, stepDelayMs: 0,
    deliver: async ({ rawBody }) => {
      const e = JSON.parse(rawBody); seen.push(e);
      const listen = [{ type: 'listen', timeoutSeconds: 8, maxSeconds: 20 }];
      const instructions = e.type === 'call.answered' || e.type === 'speech.collected' ? listen : e.type === 'speech.timeout' ? [{ type: 'hangup' }] : [];
      return { status: 200, body: JSON.stringify({ instructions }) };
    },
  });
  assert.equal(speechInputOf(adapter), 'transcript');
  adapter.sandbox.scriptSpeech('+8801712345671', ['আমার অর্ডার কোথায়', { text: 'ধন্যবাদ', confidence: 0.5 }]);
  await adapter.createOutboundCall({ clientReference: 'ref-1', to: '+8801712345671' });
  await adapter.sandbox.idle();
  assert.deepEqual(seen.map((e) => e.type), ['call.ringing', 'call.answered', 'speech.collected', 'speech.collected', 'speech.timeout', 'call.ended']);
  assert.equal(seen[2].transcript, 'আমার অর্ডার কোথায়'); assert.equal(seen[2].confidence, 0.92); assert.equal(seen[2].language, 'bn-BD');
  assert.equal(seen[3].confidence, 0.5, 'the recogniser\'s doubt is passed on');
  // a normal event of the adapter carries the speech through normalisation
  const normalised = adapter.normalizeWebhook({ rawBody: JSON.stringify(seen[2]), headers: {} });
  assert.equal(normalised.type, 'speech.collected'); assert.equal(normalised.transcript, 'আমার অর্ডার কোথায়'); assert.equal(normalised.speechConfidence, 0.92);
  assert.deepEqual(checkNormalizedEvent(normalised), []);
});

test('a normalised speech event is checked: type known, transcript text', () => {
  const base = { eventId: 'e1', providerCallId: 'p1', type: 'speech.collected', occurredAt: '2026-12-01T10:00:00.000Z', digits: null, reason: null, durationSeconds: null, costMinor: null, transcript: 'আমার অর্ডার কোথায়', speechConfidence: 0.9, speechLanguage: 'bn-BD', speechMs: 1500 };
  assert.deepEqual(checkNormalizedEvent(base), []);
  assert.notDeepEqual(checkNormalizedEvent({ ...base, type: 'speech.shouted' }), []);
});
