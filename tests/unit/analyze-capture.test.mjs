import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCaptures, parseBody, parseTime, percentile } from '../../infrastructure/scripts/phase0/analyze-capture.mjs';

const json = (obj) => JSON.stringify(obj);
const rec = (rawBody, receivedAt, extra = {}) => ({ rawBody, receivedAt, headers: { 'content-type': 'application/json' }, ...extra });

test('parseBody handles JSON, form-encoded and unparsable bodies', () => {
  assert.deepEqual(parseBody('{"a":1}'), { a: 1 });
  assert.deepEqual(parseBody('CallSid=CA1&CallStatus=ringing', 'application/x-www-form-urlencoded'), { CallSid: 'CA1', CallStatus: 'ringing' });
  assert.equal(parseBody('not json'), null);
});

test('parseTime handles ISO, epoch seconds, epoch milliseconds and garbage', () => {
  assert.equal(parseTime('2026-11-22T10:00:00Z'), Date.parse('2026-11-22T10:00:00Z'));
  assert.equal(parseTime('1800000000'), 1_800_000_000_000);
  assert.equal(parseTime('1800000000000'), 1_800_000_000_000);
  assert.equal(parseTime('garbage'), null);
  assert.equal(parseTime(null), null);
});

test('percentile uses nearest rank', () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(percentile(values, 50), 50);
  assert.equal(percentile(values, 95), 100);
  assert.equal(percentile([], 50), null);
});

test('detects duplicate deliveries and out-of-order events per call', () => {
  const records = [
    rec(json({ call_id: 'c1', status: 'ringing', timestamp: '2026-11-22T10:00:01Z' }), '2026-11-22T10:00:02Z'),
    rec(json({ call_id: 'c1', status: 'completed', timestamp: '2026-11-22T10:00:30Z' }), '2026-11-22T10:00:32Z'),
    rec(json({ call_id: 'c1', status: 'answered', timestamp: '2026-11-22T10:00:10Z' }), '2026-11-22T10:00:35Z'),
    rec(json({ call_id: 'c1', status: 'completed', timestamp: '2026-11-22T10:00:30Z' }), '2026-11-22T10:00:36Z'),
    rec(json({ call_id: 'c2', status: 'ringing', timestamp: '2026-11-22T10:01:00Z' }), '2026-11-22T10:01:01Z'),
  ];
  const result = analyzeCaptures(records);
  assert.equal(result.totalDeliveries, 5);
  assert.equal(result.duplicateDeliveries, 1);
  assert.equal(result.uniqueEvents, 4);
  assert.equal(result.outOfOrderCalls, 1);
  const c1 = result.calls.find((c) => c.callId === 'c1');
  assert.equal(c1.outOfOrder, true);
  assert.equal(c1.duplicates, 1);
  assert.deepEqual(c1.statuses, ['ringing', 'completed', 'answered']);
  assert.equal(result.calls.find((c) => c.callId === 'c2').outOfOrder, false);
});

test('computes callback latency statistics and counts negative latency (clock skew)', () => {
  const records = [
    rec(json({ call_id: 'a', status: 's', timestamp: '2026-11-22T10:00:00Z' }), '2026-11-22T10:00:01Z'),
    rec(json({ call_id: 'b', status: 's', timestamp: '2026-11-22T10:00:00Z' }), '2026-11-22T10:00:03Z'),
    rec(json({ call_id: 'c', status: 's', timestamp: '2026-11-22T10:00:05Z' }), '2026-11-22T10:00:04Z'),
  ];
  const { latencyMs } = analyzeCaptures(records);
  assert.equal(latencyMs.count, 3);
  assert.equal(latencyMs.min, -1000);
  assert.equal(latencyMs.max, 3000);
  assert.equal(latencyMs.p50, 1000);
  assert.equal(latencyMs.negativeCount, 1);
});

test('counts unmapped bodies and invalid signatures; supports form-encoded provider payloads', () => {
  const records = [
    rec('plain text', '2026-11-22T10:00:00Z', { signatureValid: false }),
    {
      rawBody: 'CallSid=CA9&CallStatus=completed&Timestamp=1800000000',
      receivedAt: '2027-01-15T08:00:02Z',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      signatureValid: true,
    },
  ];
  const result = analyzeCaptures(records);
  assert.equal(result.unmapped, 1);
  assert.equal(result.invalidSignatures, 1);
  assert.equal(result.calls[0].callId, 'CA9');
  assert.deepEqual(result.calls[0].statuses, ['completed']);
});

test('identical bodies without a provider timestamp are treated as duplicates', () => {
  const body = json({ call_id: 'x', status: 'completed' });
  const result = analyzeCaptures([rec(body, '2026-11-22T10:00:00Z'), rec(body, '2026-11-22T10:00:05Z')]);
  assert.equal(result.duplicateDeliveries, 1);
  assert.equal(result.latencyMs, null);
});
