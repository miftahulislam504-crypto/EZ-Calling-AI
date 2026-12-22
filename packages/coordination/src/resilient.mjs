import { runExclusive } from './exclusive.mjs';

/**
 * Keep the platform up when the shared driver is unreachable. A call that fails on the shared driver is answered by a local
 * fallback (request limits then count per process, each process allowing its share of the limit; leases are not exclusive across processes), the state is marked
 * degraded, and the shared driver is tried again after `probeMs` so that calls do not each wait for a timeout.
 * Availability is chosen over strictness here: a Redis outage must not stop customers being called or staff signing in.
 *
 * @param {{ primary: any, fallback: any, share?: number, probeMs?: number, clock?: { nowMs(): number }, onChange?: (state: { degraded: boolean, error?: string }) => void }} options
 */
export function createResilientCoordinator({ primary, fallback, share = 1, probeMs = 5000, clock = { nowMs: () => Date.now() }, onChange = () => {} }) {
  const state = { degraded: false, since: null, lastError: null, fallbackCalls: 0, recoveries: 0, nextProbeAt: 0 };

  async function call(group, method, args) {
    const useFallback = state.degraded && clock.nowMs() < state.nextProbeAt;
    if (!useFallback) {
      try {
        const result = await primary[group][method](...args);
        if (state.degraded) { state.degraded = false; state.since = null; state.recoveries += 1; onChange({ degraded: false }); }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 200) : 'failed';
        if (!state.degraded) { state.degraded = true; state.since = new Date(clock.nowMs()).toISOString(); onChange({ degraded: true, error: message }); }
        state.lastError = message;
        state.nextProbeAt = clock.nowMs() + probeMs;
      }
    }
    state.fallbackCalls += 1;
    // While each process counts on its own, each gets only its share of a limit, so all of them together stay near the configured number.
    if (group === 'counters' && share > 1) return fallback[group][method](args[0], Math.max(1, Math.ceil(args[1] / share)), ...args.slice(2));
    return fallback[group][method](...args);
  }

  const wrap = (group, methods) => Object.fromEntries(methods.map((m) => [m, (...args) => call(group, m, args)]));
  const leases = wrap('leases', ['acquire', 'renew', 'release', 'holder']);
  return {
    driver: primary.driver,
    shared: primary.shared,
    counters: wrap('counters', ['hit', 'peek']),
    leases: { ...leases, runExclusive: (name, owner, ttlMs, fn, options) => runExclusive(leases, name, owner, ttlMs, fn, options) },
    cache: wrap('cache', ['get', 'set', 'del']),
    presence: wrap('presence', ['beat', 'leave', 'list']),
    /** Throws while the shared driver is down, so readiness can report it. Never uses the fallback. */
    async ping() { await primary.ping(); },
    status: () => ({ driver: primary.driver, shared: primary.shared, degraded: state.degraded, since: state.since, lastError: state.lastError, fallbackCalls: state.fallbackCalls, recoveries: state.recoveries }),
    async prune() { return fallback.prune(); },
    async close() { await Promise.allSettled([primary.close(), fallback.close()]); },
  };
}
