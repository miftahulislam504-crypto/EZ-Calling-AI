import test from 'node:test';
import assert from 'node:assert/strict';
import { addDaysIso, addMonthsIso } from '../../apps/api/src/common/dates.mjs';
import { billableUnits, effectivePriceMinor } from '../../apps/api/src/modules/billing/billing.util.mjs';

test('adding months keeps the day of month and uses the last day of a shorter month', () => {
  assert.equal(addMonthsIso('2026-01-15T10:00:00.000Z', 1), '2026-02-15T10:00:00.000Z');
  assert.equal(addMonthsIso('2026-01-31T10:00:00.000Z', 1), '2026-02-28T10:00:00.000Z');
  assert.equal(addMonthsIso('2028-01-31T00:00:00.000Z', 1), '2028-02-29T00:00:00.000Z', 'leap year');
  assert.equal(addMonthsIso('2026-12-20T08:30:00.000Z', 2), '2027-02-20T08:30:00.000Z', 'across the year');
  assert.equal(addDaysIso('2026-12-13T00:00:00.000Z', 14), '2026-12-27T00:00:00.000Z');
});

test('raw usage becomes plan units rounded up once for the whole period', () => {
  assert.equal(billableUnits('connected_seconds', 0), 0);
  assert.equal(billableUnits('connected_seconds', 1), 1);
  assert.equal(billableUnits('connected_seconds', 60), 1);
  assert.equal(billableUnits('connected_seconds', 61), 2);
  assert.equal(billableUnits('tts_characters', 1001), 2);
  assert.equal(billableUnits('call_attempts', 7), 7);
  assert.equal(billableUnits('ai_tokens', -5), 0, 'never negative');
});

test('a negotiated price replaces the plan price, including a price of zero', () => {
  assert.equal(effectivePriceMinor({ price_override_minor: null }, { price_minor: 199_900 }), 199_900);
  assert.equal(effectivePriceMinor({ price_override_minor: 150_000 }, { price_minor: 199_900 }), 150_000);
  assert.equal(effectivePriceMinor({ price_override_minor: 0 }, { price_minor: 199_900 }), 0);
});
