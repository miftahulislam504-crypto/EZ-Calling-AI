import { randomBytes } from 'node:crypto';

let lastMs = 0;
let counter = 0;

/**
 * A UUID whose leading bits are the time and a counter, so rows written in sequence sort in that sequence even when they share a millisecond
 * (the clock of a test, or two writes in one request). Used where "latest" must be decided by order of writing: call history, consent records.
 */
export function orderedId() {
  const ms = Date.now();
  if (ms === lastMs) counter += 1; else { lastMs = ms; counter = 0; }
  const hex = ms.toString(16).padStart(12, '0');
  const c = counter.toString(16).padStart(4, '0').slice(-4);
  const r = randomBytes(8).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8)}-7${c.slice(0, 3)}-8${c.slice(3)}${r.slice(0, 2)}-${r.slice(2, 14)}`;
}
