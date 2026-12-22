import { createMemoryCoordinator } from './memory-driver.mjs';
import { createRedisCoordinator } from './redis-driver.mjs';
import { createResilientCoordinator } from './resilient.mjs';
export { createMemoryCoordinator } from './memory-driver.mjs';
export { createRedisCoordinator, RENEW_SCRIPT, RELEASE_SCRIPT } from './redis-driver.mjs';
export { createResilientCoordinator } from './resilient.mjs';
export { createRespClient, encodeCommand, parseReply, RespError } from './resp.mjs';
export { createWindowCounters, createLeaseTable, createTtlCache, createPresenceTable } from './local.mjs';
export { runExclusive } from './exclusive.mjs';

/**
 * Coordination port: state that several API and worker processes must share (plan section 7.2: Redis for short-lived cache and locks).
 *   counters.hit(key, limit, windowMs) -> { allowed, limit, remaining, retryAfterSeconds }     counters.peek(key, limit)
 *   leases.acquire(name, owner, ttlMs) -> boolean     renew     release     holder     runExclusive(name, owner, ttlMs, fn, { waitMs, pollMs })
 *   cache.get(key) -> value | null     cache.set(key, value, ttlMs)     cache.del(key)
 *   presence.beat(id, info, ttlMs)     presence.leave(id)     presence.list() -> [{ id, ...info, seenAt }]
 *   ping()     prune()     close()
 * PostgreSQL stays the source of truth; nothing kept here may be the only copy of business data (plan section 22, decision 3).
 *
 * @param {{ driver: 'memory' | 'redis', redisUrl?: string, prefix?: string, probeMs?: number, commandTimeoutMs?: number, instances?: number }} config
 * @param {{ clock?: { nowMs(): number }, onChange?: (state: any) => void }} [options]
 */
export function createCoordinator(config, options = {}) {
  const local = createMemoryCoordinator({ clock: options.clock });
  if (config.driver !== 'redis') return local;
  const primary = createRedisCoordinator({ url: config.redisUrl, prefix: config.prefix, commandTimeoutMs: config.commandTimeoutMs });
  return createResilientCoordinator({ primary, fallback: local, share: config.instances, probeMs: config.probeMs, clock: options.clock, onChange: options.onChange });
}
