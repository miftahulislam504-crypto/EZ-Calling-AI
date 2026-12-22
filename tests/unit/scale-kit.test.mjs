import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { sizeDeployment, DEFAULT_ASSUMPTIONS } from '../../packages/scale-kit/src/index.mjs';

test('a small shop still gets two of each process, so one failure does not stop the platform', () => {
  const p = sizeDeployment({ ordersPerDay: 100 });
  assert.equal(p.recommended.apiInstances, 2); assert.equal(p.recommended.callWorkers, 2);
  assert.equal(p.recommended.providerLines, 1); assert.equal(p.recommended.redisMemoryMb, 64);
  assert.deepEqual(p.warnings, []);
});

test('lines follow Little\'s law: arrival rate times the time a call holds a line, with headroom', () => {
  const p = sizeDeployment({ ordersPerDay: 24_000, peakHourShare: 0.15, attemptsPerOrder: 1, answerRate: 1, ringSeconds: 20, connectedSeconds: 40, safetyFactor: 1.5 });
  assert.equal(p.peak.attemptsPerSecond, 1); assert.equal(p.peak.concurrentCalls, 60); assert.equal(p.recommended.providerLines, 90);
});

test('more orders never need less of anything', () => {
  const sizes = [1000, 10_000, 100_000, 1_000_000].map((n) => sizeDeployment({ ordersPerDay: n }).recommended);
  for (let i = 1; i < sizes.length; i += 1) for (const key of Object.keys(sizes[i])) assert.ok(sizes[i][key] >= sizes[i - 1][key], `${key} at step ${i}`);
});

test('it warns when the provider cannot carry the peak and when the database connections run out', () => {
  const p = sizeDeployment({ ordersPerDay: 1_000_000, providerConcurrencyLimit: 10 });
  assert.ok(p.warnings.some((w) => /provider allows 10/.test(w)));
  assert.ok(p.warnings.some((w) => /database connections/.test(w)));
  assert.match(p.note, /not a measurement/);
});

test('values outside their range are refused, and the defaults are not changed by a call', () => {
  assert.throws(() => sizeDeployment({ ordersPerDay: 0 }), RangeError);
  assert.throws(() => sizeDeployment({ ordersPerDay: 10, answerRate: 2 }), /answerRate/);
  sizeDeployment({ ordersPerDay: 10, safetyFactor: 3 });
  assert.equal(DEFAULT_ASSUMPTIONS.safetyFactor, 1.5);
});

test('the command line prints the plan and fails clearly on a bad argument', () => {
  const out = execFileSync(process.execPath, ['scripts/scale-plan.mjs', '--orders-per-day', '2000', '--json'], { encoding: 'utf8' });
  assert.equal(JSON.parse(out).ordersPerDay, 2000);
  assert.throws(() => execFileSync(process.execPath, ['scripts/scale-plan.mjs', '--orders-per-day', '-5'], { stdio: 'pipe' }));
});
