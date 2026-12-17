/** Time source. Injected everywhere so expiry, lockout and TOTP logic can be tested without sleeping. */
export const systemClock = { now: () => new Date(), nowMs: () => Date.now() };

export function createManualClock(start = '2026-11-23T10:00:00.000Z') {
  let ms = new Date(start).getTime();
  return { now: () => new Date(ms), nowMs: () => ms, advance(deltaMs) { ms += deltaMs; }, set(value) { ms = new Date(value).getTime(); } };
}

export const iso = (clock) => clock.now().toISOString();
