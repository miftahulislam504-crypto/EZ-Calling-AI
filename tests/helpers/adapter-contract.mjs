import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTER_METHODS, assertProviderAdapter, checkInstructions, checkNormalizedEvent, computeSignature } from '../../packages/provider-sdk/src/index.mjs';

/**
 * Contract every voice provider adapter must satisfy (plan section 17.1: provider adapter contract tests). A new live adapter is added to the
 * list in tests/contract/provider-adapter-contract.test.mjs and must pass the same checks.
 * @param {string} name @param {(opts: { webhookSecrets: string[], deliver?: Function, clock: { nowMs(): number } }) => any} create
 * @param {{ rawEvent: (secret: string) => { rawBody: string, headers: Record<string, string> } }} helpers
 */
export function runAdapterContract(name, create, helpers) {
  const SECRET = 'whsec_contract_test_secret';
  const clock = { nowMs: () => Date.parse('2026-11-23T10:00:00Z') };

  test(`${name}: exposes the full adapter interface and a capability profile`, () => {
    const adapter = assertProviderAdapter(create({ webhookSecrets: [SECRET], clock }));
    for (const method of ADAPTER_METHODS) assert.equal(typeof adapter[method], 'function', method);
    for (const key of ['supportsDtmf', 'supportsTts', 'supportsAudioPlayback', 'supportsTransfer', 'supportsMediaStreaming', 'supportsRecording', 'supportsCallerIdSelection']) assert.equal(typeof adapter.capabilities[key], 'boolean', key);
  });

  test(`${name}: accepts an authentic callback and refuses forged, tampered, stale or unsigned ones`, () => {
    const adapter = create({ webhookSecrets: [SECRET], clock });
    const good = helpers.rawEvent(SECRET, clock.nowMs());
    assert.equal(adapter.verifyWebhook(good), true);
    assert.equal(adapter.verifyWebhook({ ...good, rawBody: `${good.rawBody} ` }), false, 'body changed');
    assert.equal(adapter.verifyWebhook(helpers.rawEvent('whsec_other_secret', clock.nowMs())), false, 'wrong secret');
    assert.equal(adapter.verifyWebhook(helpers.rawEvent(SECRET, clock.nowMs() - 3_600_000)), false, 'old timestamp (replay)');
    assert.equal(adapter.verifyWebhook({ rawBody: good.rawBody, headers: {} }), false, 'no signature');
  });

  test(`${name}: normalises a callback into the platform event shape`, () => {
    const adapter = create({ webhookSecrets: [SECRET], clock });
    const event = adapter.normalizeWebhook(helpers.rawEvent(SECRET, clock.nowMs()));
    assert.deepEqual(checkNormalizedEvent(event), []);
  });

  test(`${name}: renders platform instructions in its own response format`, () => {
    const adapter = create({ webhookSecrets: [SECRET], clock });
    const list = [{ type: 'say', text: 'হ্যালো', language: 'bn' }, { type: 'collect_dtmf', digits: 1, timeoutSeconds: 8, prompt: [{ type: 'say', text: 'মেনু', language: 'bn' }] }];
    assert.deepEqual(checkInstructions(list), []);
    const out = adapter.renderControl(list);
    assert.equal(typeof out.contentType, 'string'); assert.equal(typeof out.body, 'string');
    assert.ok(out.body.length > 0);
  });

  test(`${name}: the same client reference never creates two calls, and the status request finds the call by it`, async () => {
    const adapter = create({ webhookSecrets: [SECRET], clock });
    assert.deepEqual(await adapter.getCallStatus({ clientReference: 'attempt-unknown' }), { found: false });
    const first = await adapter.createOutboundCall({ clientReference: 'attempt-1', to: '+8801712345671', from: '+8809600000000', metadata: {} });
    const second = await adapter.createOutboundCall({ clientReference: 'attempt-1', to: '+8801712345671', from: '+8809600000000', metadata: {} });
    assert.equal(second.providerCallId, first.providerCallId);
    const status = await adapter.getCallStatus({ clientReference: 'attempt-1' });
    assert.equal(status.found, true); assert.equal(status.providerCallId, first.providerCallId);
    await adapter.sandbox?.idle?.();
  });
}

export const signedRaw = (secret, nowMs, payload) => {
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(nowMs / 1000));
  return { rawBody, headers: { 'x-provider-timestamp': timestamp, 'x-provider-signature': computeSignature(secret, rawBody, timestamp), 'content-type': 'application/json' } };
};
