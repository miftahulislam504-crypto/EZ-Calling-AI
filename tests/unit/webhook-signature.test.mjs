import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSignature, verifySignature } from '../../packages/provider-sdk/src/webhook-signature.mjs';

const secret = 'whsec_test';
const body = '{"call_id":"c1","status":"completed"}';

test('valid signature verifies, with or without the sha256= prefix', () => {
  const sig = computeSignature(secret, body);
  assert.equal(verifySignature({ secret, body, signature: sig }), true);
  assert.equal(verifySignature({ secret, body, signature: `sha256=${sig}` }), true);
});

test('wrong secret, tampered body, missing or malformed signature fail', () => {
  const sig = computeSignature(secret, body);
  assert.equal(verifySignature({ secret: 'other', body, signature: sig }), false);
  assert.equal(verifySignature({ secret, body: `${body} `, signature: sig }), false);
  assert.equal(verifySignature({ secret, body, signature: undefined }), false);
  assert.equal(verifySignature({ secret, body, signature: 'zz' }), false);
  assert.equal(verifySignature({ secret: '', body, signature: sig }), false);
});

test('timestamped signatures enforce the replay window', () => {
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const sig = computeSignature(secret, body, ts);
  assert.equal(verifySignature({ secret, body, signature: sig, timestamp: ts, toleranceSeconds: 300, now }), true);
  assert.equal(verifySignature({ secret, body, signature: sig, timestamp: ts, toleranceSeconds: 300, now: now + 301_000 }), false);
  assert.equal(verifySignature({ secret, body, signature: sig, toleranceSeconds: 300, now }), false, 'timestamp missing');
  assert.equal(verifySignature({ secret, body, signature: sig, timestamp: 'abc', toleranceSeconds: 300, now }), false);
});

test('a signature over the body alone is not valid for a timestamped payload', () => {
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);
  const bodyOnly = computeSignature(secret, body);
  assert.equal(verifySignature({ secret, body, signature: bodyOnly, timestamp: ts, toleranceSeconds: 300, now }), false);
});
