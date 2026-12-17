// Time zone arithmetic for quiet hours, calling windows and holidays (plan section 9). Storage is UTC; the business time zone decides what "23:00" means.

const cache = new Map();
function formatter(timeZone) {
  if (!cache.has(timeZone)) {
    cache.set(timeZone, new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }));
  }
  return cache.get(timeZone);
}
const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Local calendar and clock fields of an instant in a time zone. weekday: 0 = Sunday. */
export function localParts(ms, timeZone) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const year = Number(parts.year); const month = Number(parts.month); const day = Number(parts.day);
  const hour = Number(parts.hour); const minute = Number(parts.minute);
  return { year, month, day, hour, minute, second: Number(parts.second), weekday: WEEKDAYS[parts.weekday], minutesOfDay: hour * 60 + minute, dateKey: `${parts.year}-${parts.month}-${parts.day}` };
}

const offsetMs = (ms, timeZone) => { const p = localParts(ms, timeZone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };

/** The UTC instant at which the wall clock of `timeZone` shows the given date and time. */
export function zonedTimeToUtcMs(year, month, day, hour, minute, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - offsetMs(guess, timeZone);
  const second = guess - offsetMs(first, timeZone);
  return second;
}

export const parseHm = (text) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text)); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
export const isHm = (text) => parseHm(text) !== null;

/** True when `minutes` falls inside [start, end). A window with start after end crosses midnight; equal bounds mean no window. */
export function inWindow(minutes, start, end) {
  if (start === end) return false;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

const addDays = (p, days) => { const d = new Date(Date.UTC(p.year, p.month - 1, p.day + days)); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: (p.weekday + days + 7 * 10) % 7 }; };
const at = (day, minutes, timeZone) => zonedTimeToUtcMs(day.year, day.month, day.day, Math.floor(minutes / 60), minutes % 60, timeZone);

/**
 * Is calling allowed at `ms`? When it is not, `nextMs` is the earliest instant at which the rule that blocked it stops blocking.
 * @param {{ ms: number, timeZone: string, quietStart: string, quietEnd: string, workingHoursEnabled?: boolean, workingDays?: number[], workingStart?: string, workingEnd?: string, holidays?: string[], customerStart?: string | null, customerEnd?: string | null }} input
 * @returns {{ allowed: true } | { allowed: false, reason: 'quiet_hours' | 'holiday' | 'outside_working_hours' | 'customer_window', nextMs: number }}
 */
export function evaluateWindow(input) {
  const { ms, timeZone } = input;
  const p = localParts(ms, timeZone);
  const quietStart = parseHm(input.quietStart); const quietEnd = parseHm(input.quietEnd);
  if (quietStart !== null && quietEnd !== null && inWindow(p.minutesOfDay, quietStart, quietEnd)) {
    return { allowed: false, reason: 'quiet_hours', nextMs: at(addDays(p, p.minutesOfDay < quietEnd ? 0 : 1), quietEnd, timeZone) };
  }
  if ((input.holidays ?? []).includes(p.dateKey)) return { allowed: false, reason: 'holiday', nextMs: at(addDays(p, 1), 0, timeZone) };
  if (input.workingHoursEnabled) {
    const days = input.workingDays?.length ? input.workingDays : [0, 1, 2, 3, 4, 5, 6];
    const start = parseHm(input.workingStart) ?? 0; const end = parseHm(input.workingEnd) ?? 1440;
    if (days.includes(p.weekday) && p.minutesOfDay >= start && p.minutesOfDay < end) { /* inside */ } else {
      let offset = days.includes(p.weekday) && p.minutesOfDay < start ? 0 : 1;
      while (!days.includes(addDays(p, offset).weekday) && offset < 8) offset += 1;
      return { allowed: false, reason: 'outside_working_hours', nextMs: at(addDays(p, offset), start, timeZone) };
    }
  }
  const cs = parseHm(input.customerStart); const ce = parseHm(input.customerEnd);
  if (cs !== null && ce !== null && !inWindow(p.minutesOfDay, cs, ce)) {
    return { allowed: false, reason: 'customer_window', nextMs: at(addDays(p, p.minutesOfDay < cs ? 0 : 1), cs, timeZone) };
  }
  return { allowed: true };
}

/** The first instant at or after `ms` when calling is allowed (rules can stack, so this re-checks after each jump). `reason` is what blocked the original instant. */
export function nextAllowedMs(input) {
  let ms = input.ms;
  let reason = null;
  for (let i = 0; i < 24; i += 1) {
    const result = /** @type {any} */ (evaluateWindow({ ...input, ms }));
    if (result.allowed) return { ms, deferred: ms !== input.ms, reason };
    reason ??= result.reason;
    ms = Math.max(result.nextMs, ms + 1000);
  }
  return { ms, deferred: true, reason, exhausted: true };
}

/** Start of the next local day (used for daily caps and budgets). */
export function nextLocalMidnightMs(ms, timeZone) { const p = localParts(ms, timeZone); return at(addDays(p, 1), 0, timeZone); }
export function startOfLocalDayMs(ms, timeZone) { const p = localParts(ms, timeZone); return at(p, 0, timeZone); }
