import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateWindow, inWindow, localParts, nextAllowedMs, nextLocalMidnightMs, parseHm, startOfLocalDayMs, zonedTimeToUtcMs } from '../../apps/api/src/common/time-zone.mjs';

const DHAKA = 'Asia/Dhaka';
const policy = { quietStart: '23:00', quietEnd: '07:00' };
const at = (iso) => Date.parse(iso);

test('local time follows the business time zone, not the server', () => {
  const p = localParts(at('2026-11-23T17:30:00Z'), DHAKA);
  assert.equal(p.dateKey, '2026-11-23'); assert.equal(p.hour, 23); assert.equal(p.minute, 30); assert.equal(p.weekday, 1);
  assert.equal(localParts(at('2026-11-23T18:30:00Z'), DHAKA).dateKey, '2026-11-24', 'the date changes at local midnight');
});

test('wall clock to UTC round trips, including across a daylight saving change', () => {
  assert.equal(zonedTimeToUtcMs(2026, 11, 24, 7, 0, DHAKA), at('2026-11-24T01:00:00Z'));
  assert.equal(zonedTimeToUtcMs(2026, 11, 1, 12, 0, 'America/New_York'), at('2026-11-01T17:00:00Z'), 'standard time after the change');
  assert.equal(zonedTimeToUtcMs(2026, 7, 1, 12, 0, 'America/New_York'), at('2026-07-01T16:00:00Z'), 'daylight time');
});

test('quiet hours cross midnight and end at the configured local time', () => {
  assert.equal(inWindow(parseHm('23:30'), parseHm('23:00'), parseHm('07:00')), true);
  assert.equal(inWindow(parseHm('03:00'), parseHm('23:00'), parseHm('07:00')), true);
  assert.equal(inWindow(parseHm('07:00'), parseHm('23:00'), parseHm('07:00')), false, 'the end is not inside');
  const late = evaluateWindow({ ms: at('2026-11-23T17:30:00Z'), timeZone: DHAKA, ...policy });
  assert.equal(late.allowed, false); assert.equal(late.reason, 'quiet_hours'); assert.equal(late.nextMs, at('2026-11-24T01:00:00Z'));
  const early = evaluateWindow({ ms: at('2026-11-23T22:00:00Z'), timeZone: DHAKA, ...policy }); // 04:00 local
  assert.equal(early.allowed, false); assert.equal(early.nextMs, at('2026-11-24T01:00:00Z'), 'same morning');
  assert.equal(evaluateWindow({ ms: at('2026-11-23T10:00:00Z'), timeZone: DHAKA, ...policy }).allowed, true);
});

test('working hours, weekly days, holidays and a customer window stack with quiet hours', () => {
  const hours = { ...policy, workingHoursEnabled: true, workingDays: [0, 1, 2, 3, 4], workingStart: '09:00', workingEnd: '18:00' };
  assert.equal(evaluateWindow({ ms: at('2026-11-23T05:00:00Z'), timeZone: DHAKA, ...hours }).allowed, true); // Monday 11:00
  const evening = evaluateWindow({ ms: at('2026-11-23T13:00:00Z'), timeZone: DHAKA, ...hours }); // Monday 19:00
  assert.equal(evening.reason, 'outside_working_hours'); assert.equal(evening.nextMs, at('2026-11-24T03:00:00Z'));
  const friday = evaluateWindow({ ms: at('2026-11-27T05:00:00Z'), timeZone: DHAKA, ...hours }); // Friday is day 5, not working
  assert.equal(friday.allowed, false); assert.equal(friday.nextMs, at('2026-11-29T03:00:00Z'), 'next working day is Sunday');
  const holiday = evaluateWindow({ ms: at('2026-12-16T05:00:00Z'), timeZone: DHAKA, ...policy, holidays: ['2026-12-16'] });
  assert.equal(holiday.reason, 'holiday'); assert.equal(holiday.nextMs, at('2026-12-16T18:00:00Z'));
  const window = evaluateWindow({ ms: at('2026-11-23T05:00:00Z'), timeZone: DHAKA, ...policy, customerStart: '14:00', customerEnd: '20:00' });
  assert.equal(window.reason, 'customer_window'); assert.equal(window.nextMs, at('2026-11-23T08:00:00Z'));
});

test('nextAllowedMs keeps moving until every rule agrees', () => {
  const r = nextAllowedMs({ ms: at('2026-11-23T17:30:00Z'), timeZone: DHAKA, ...policy, customerStart: '09:00', customerEnd: '12:00' });
  assert.equal(r.ms, at('2026-11-24T03:00:00Z')); assert.equal(r.deferred, true); assert.equal(r.reason, 'quiet_hours');
  assert.equal(nextAllowedMs({ ms: at('2026-11-23T10:00:00Z'), timeZone: DHAKA, ...policy }).deferred, false);
});

test('local day boundaries', () => {
  assert.equal(startOfLocalDayMs(at('2026-11-23T10:00:00Z'), DHAKA), at('2026-11-22T18:00:00Z'));
  assert.equal(nextLocalMidnightMs(at('2026-11-23T10:00:00Z'), DHAKA), at('2026-11-23T18:00:00Z'));
});
