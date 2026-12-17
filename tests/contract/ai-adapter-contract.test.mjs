// Phase 6: the language model, speech to text and text to speech ports. A new adapter is added to these lists and must pass the same checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAdapter, createSandboxLlm, createSandboxStt, createSandboxTts } from '../../packages/ai-agent/src/index.mjs';
import { runLlmContract, runSttContract, runTtsContract } from '../helpers/ai-adapter-contract.mjs';

runLlmContract('sandbox language model', createSandboxLlm);
runSttContract('sandbox speech to text', createSandboxStt);
runTtsContract('sandbox text to speech', createSandboxTts);

test('an adapter with a missing method or capability is refused before use', () => {
  const llm = createSandboxLlm();
  assert.throws(() => assertAdapter({ kind: 'llm', adapter: { ...llm, summarize: undefined } }), /missing method summarize/);
  assert.throws(() => assertAdapter({ kind: 'llm', adapter: { ...llm, capabilities: { bangla: true } } }), /capability/);
  assert.throws(() => assertAdapter({ kind: 'tts', adapter: { key: 'Bad Key', label: 'x', capabilities: llm.capabilities, synthesize() {} } }), /key must be/);
  assert.throws(() => assertAdapter({ kind: 'nope', adapter: llm }), /unknown adapter kind/);
});

test('the sandbox adapters say they are sandbox adapters, so they can never be switched on for live calls', () => {
  assert.equal(createSandboxLlm().sandbox, true); assert.equal(createSandboxStt().sandbox, true); assert.equal(createSandboxTts().sandbox, true);
});
