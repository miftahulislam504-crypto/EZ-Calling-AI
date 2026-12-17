import test from 'node:test';
import assert from 'node:assert/strict';
import { bindContext, createHealth, createLogger, createMetrics, getContext, redact, resolveCorrelationId, runWithContext } from '../../packages/observability/src/index.mjs';

test('logger writes one JSON line with level, time, context and bindings', () => {
  const lines = [];
  const log = createLogger({ level: 'info', sink: (l) => lines.push(l), now: () => new Date('2026-11-23T00:00:00Z'), bindings: { service: 'api' } });
  runWithContext({ correlationId: 'cor_12345678', actorId: 'u1' }, () => { bindContext({ businessId: 'b1' }); log.info('hello', { n: 1 }); });
  log.debug('hidden');
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), { ts: '2026-11-23T00:00:00.000Z', level: 'info', msg: 'hello', correlationId: 'cor_12345678', actorId: 'u1', businessId: 'b1', service: 'api', n: 1 });
});

test('logger redacts secrets by key name at any depth and masks phone numbers in values and messages', () => {
  const lines = [];
  const log = createLogger({ sink: (l) => lines.push(l) });
  log.info('dialing +8801712345678', { password: 'p', headers: { authorization: 'Bearer x', cookie: 'c', 'x-api-key': 'k' }, nested: { deep: { recoveryCode: 'abc', note: 'call 01712345678 now' } }, otp: '123456', totpSecret: 's' });
  const out = lines[0];
  for (const leaked of ['Bearer x', '+8801712345678', 'abc', '123456', '"p"']) assert.equal(out.includes(leaked), false, leaked);
  assert.match(out, /\*\*\*\*\*\*\*\*\*\*678/);
  assert.equal(JSON.parse(out).headers.authorization, '[REDACTED]');
});

test('redact handles errors, arrays, cycles by depth limit, and keeps ordinary values', () => {
  assert.deepEqual(redact({ a: [1, { token: 'x' }], b: null, c: undefined, d: true }), { a: [1, { token: '[REDACTED]' }], b: null, c: undefined, d: true });
  const e = redact(new Error('failed for +8801712345678'));
  assert.equal(e.message.includes('1712345678'), false);
  const cyc = {}; cyc.self = cyc;
  assert.ok(JSON.stringify(redact(cyc)).includes('[Truncated]'));
});

test('correlation ids: accepted when plain, regenerated when unsafe', () => {
  assert.equal(resolveCorrelationId('abc-12345'), 'abc-12345');
  assert.match(resolveCorrelationId('x'), /^cor_/);
  assert.match(resolveCorrelationId('a b c d e f g h'), /^cor_/);
  assert.match(resolveCorrelationId(undefined), /^cor_/);
  assert.deepEqual(getContext(), {});
});

test('metrics: counters, gauges and histograms render in Prometheus text format with escaping and a cardinality cap', () => {
  const m = createMetrics();
  const c = m.counter('jobs_total', 'Jobs', ['kind']);
  c.inc({ kind: 'a' }); c.inc({ kind: 'a' }, 2); c.inc({ kind: 'we"ird\\x' });
  const g = m.gauge('depth', 'Depth'); g.set({}, 5); g.inc({}); g.dec({}, 2);
  const h = m.histogram('lat_seconds', 'Latency', ['op'], [0.1, 1]);
  h.observe({ op: 'x' }, 0.05); h.observe({ op: 'x' }, 0.5); h.observe({ op: 'x' }, 5);
  const text = m.render();
  assert.match(text, /# TYPE jobs_total counter/);
  assert.match(text, /jobs_total\{kind="a"\} 3/);
  assert.match(text, /jobs_total\{kind="we\\"ird\\\\x"\} 1/);
  assert.match(text, /depth 4/);
  assert.match(text, /lat_seconds_bucket\{op="x",le="0.1"\} 1/);
  assert.match(text, /lat_seconds_bucket\{op="x",le="1"\} 2/);
  assert.match(text, /lat_seconds_bucket\{op="x",le="\+Inf"\} 3/);
  assert.match(text, /lat_seconds_count\{op="x"\} 3/);
  assert.equal(m.read('jobs_total', { kind: 'a' }), 3);
  assert.throws(() => m.counter('jobs_total', 'dup'));
  const capped = m.counter('wide_total', 'Wide', ['id']);
  for (let i = 0; i < 1100; i += 1) capped.inc({ id: String(i) });
  assert.equal(m.render().split('\n').filter((l) => l.startsWith('wide_total')).length, 1000);
});

test('health registry: ok, degraded for non-critical failures, down for critical failures, and timeouts', async () => {
  const h = createHealth({ timeoutMs: 50 });
  assert.deepEqual(h.live(), { status: 'ok' });
  h.register('db', async () => {});
  h.register('cache', async () => { throw new Error('boom'); }, { critical: false });
  let r = await h.ready();
  assert.equal(r.status, 'degraded');
  assert.equal(r.checks.cache.error, 'boom');
  h.register('slow', () => new Promise(() => {}));
  r = await h.ready();
  assert.equal(r.status, 'down');
  assert.equal(r.checks.slow.error, 'timeout');
});
