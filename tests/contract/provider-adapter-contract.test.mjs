import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDER_KINDS, SANDBOX_SCENARIOS, createSandboxAdapter, scenarioForPhone } from '../../packages/provider-sdk/src/index.mjs';
import { runAdapterContract, signedRaw } from '../helpers/adapter-contract.mjs';

runAdapterContract('sandbox', (opts) => createSandboxAdapter(opts), {
  rawEvent: (secret, nowMs) => signedRaw(secret, nowMs, { event_id: 'evt_1', type: 'call.ringing', call_id: 'sbx_000001', client_reference: 'attempt-1', occurred_at: new Date(nowMs).toISOString() }),
});

test('every registered adapter kind has a contract run above', () => {
  assert.deepEqual(Object.keys(PROVIDER_KINDS), ['sandbox'], 'add a runAdapterContract() call for each new adapter');
});

test('the sandbox is for the test environment only: it can never place a real call', () => {
  assert.deepEqual(PROVIDER_KINDS.sandbox.environments, ['test']);
});

test('sandbox scenarios follow the last digit of the number and cover every outcome', () => {
  const seen = new Set(Array.from({ length: 10 }, (_, d) => scenarioForPhone(`+88017123456${d}`)));
  assert.deepEqual([...seen].sort(), [...SANDBOX_SCENARIOS].sort());
});

test('sandbox failures are reported the way a real provider would', async () => {
  const adapter = createSandboxAdapter({ webhookSecrets: ['s'], clock: { nowMs: () => 1 } });
  adapter.sandbox.failNext('unavailable');
  await assert.rejects(() => adapter.createOutboundCall({ clientReference: 'a', to: '+8801712345671', metadata: {} }), (e) => e.name === 'ProviderError' && e.retryable === true && e.created === false);
  adapter.sandbox.failNext('rejected');
  await assert.rejects(() => adapter.createOutboundCall({ clientReference: 'b', to: '+8801712345671', metadata: {} }), (e) => e.name === 'ProviderError' && e.retryable === false);
  adapter.sandbox.failNext('timeout_not_created');
  await assert.rejects(() => adapter.createOutboundCall({ clientReference: 'c', to: '+8801712345671', metadata: {} }), (e) => e.name === 'ProviderTimeoutError');
  assert.deepEqual(await adapter.getCallStatus({ clientReference: 'c' }), { found: false });
  adapter.sandbox.failNext('timeout_created');
  await assert.rejects(() => adapter.createOutboundCall({ clientReference: 'd', to: '+8801712345671', metadata: {} }), (e) => e.name === 'ProviderTimeoutError');
  assert.equal((await adapter.getCallStatus({ clientReference: 'd' })).found, true, 'a timed-out request may still have created the call');
});
