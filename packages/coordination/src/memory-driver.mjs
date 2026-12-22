import { createLeaseTable, createPresenceTable, createTtlCache, createWindowCounters } from './local.mjs';
import { runExclusive } from './exclusive.mjs';

/**
 * Coordination port, in-process driver. Correct for one process only: counters, leases and the list of running
 * processes are not shared. Local development, tests and the fallback of the resilient wrapper use it.
 * @param {{ clock?: { nowMs(): number } }} [options]
 */
export function createMemoryCoordinator({ clock = { nowMs: () => Date.now() } } = {}) {
  const counters = createWindowCounters({ clock });
  const lease = createLeaseTable({ clock });
  const cache = createTtlCache({ clock });
  const presence = createPresenceTable({ clock });
  const leases = {
    acquire: async (name, owner, ttlMs) => lease.acquire(name, owner, ttlMs),
    renew: async (name, owner, ttlMs) => lease.renew(name, owner, ttlMs),
    release: async (name, owner) => lease.release(name, owner),
    holder: async (name) => lease.holder(name),
  };
  return {
    driver: 'memory',
    shared: false,
    counters: { hit: async (key, limit, windowMs) => counters.check(key, limit, windowMs), peek: async (key, limit) => counters.peek(key, limit) },
    leases: { ...leases, runExclusive: (name, owner, ttlMs, fn, options) => runExclusive(leases, name, owner, ttlMs, fn, options) },
    cache: { get: async (key) => cache.get(key), set: async (key, value, ttlMs) => cache.set(key, value, ttlMs), del: async (key) => cache.del(key) },
    presence: { beat: async (id, info, ttlMs) => presence.beat(id, info, ttlMs), leave: async (id) => presence.leave(id), list: async () => presence.list() },
    async ping() { /* always available */ },
    async prune() { return counters.prune() + lease.prune() + cache.prune(); },
    async close() { /* nothing to release */ },
  };
}
