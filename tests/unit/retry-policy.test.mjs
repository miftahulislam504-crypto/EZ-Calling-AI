import test from 'node:test';
import assert from 'node:assert/strict';
import { decideAfterAttempt } from '../../apps/api/src/common/retry-policy.mjs';

const gaps = { no_answer: 30, busy: 15, no_input: 30, invalid_input: 30, hangup: 30 };
const decide = (o) => decideAfterAttempt({ attemptNo: 1, maxAttempts: 3, gapMinutes: gaps, ...o });

test('no answer and busy are retried after their own gap until the attempts run out', () => {
  assert.deepEqual(decide({ providerOutcome: 'no_answer' }), { action: 'retry', gapMinutes: 30, reason: 'no_answer' });
  assert.equal(decide({ providerOutcome: 'busy' }).gapMinutes, 15);
  const last = decide({ providerOutcome: 'no_answer', attemptNo: 3 });
  assert.equal(last.action, 'exhausted'); assert.equal(last.finalOutcome, 'unreached');
});

test('a network failure is treated like no answer', () => {
  assert.equal(decide({ providerOutcome: 'failed' }).action, 'retry');
  assert.equal(decide({ providerOutcome: 'provider_error', attemptNo: 3 }).finalOutcome, 'unreached');
});

test('an invalid number or a rejected call stops and asks a person to look', () => {
  const invalid = decide({ providerOutcome: 'invalid_number' });
  assert.equal(invalid.action, 'stop'); assert.equal(invalid.reviewReason, 'invalid_number');
  const rejected = decide({ providerOutcome: 'rejected' });
  assert.equal(rejected.action, 'stop'); assert.equal(rejected.finalOutcome, 'needs_review');
});

test('an answered call with a decision is complete; without one it is retried like a missed call', () => {
  for (const response of ['confirm', 'agent', 'cancel_request']) assert.equal(decide({ providerOutcome: 'answered', customerResponse: response }).action, 'complete');
  for (const response of ['no_input', 'invalid_input', 'hangup', null]) assert.equal(decide({ providerOutcome: 'answered', customerResponse: response }).action, 'retry');
  const done = decide({ providerOutcome: 'answered', customerResponse: 'hangup', attemptNo: 3 });
  assert.equal(done.action, 'exhausted'); assert.equal(done.finalOutcome, 'no_response', 'answered but never decided is not the same as unreached');
});

test('a missing gap falls back to a safe default and the gap is never below one minute', () => {
  assert.equal(decideAfterAttempt({ providerOutcome: 'no_answer', attemptNo: 1, maxAttempts: 2, gapMinutes: {} }).gapMinutes, 30);
  assert.equal(decideAfterAttempt({ providerOutcome: 'busy', attemptNo: 1, maxAttempts: 2, gapMinutes: { busy: 0 } }).gapMinutes, 1);
});
