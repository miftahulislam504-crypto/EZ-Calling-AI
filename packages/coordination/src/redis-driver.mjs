import { createRespClient } from './resp.mjs';
import { runExclusive } from './exclusive.mjs';

// The two scripts make "only the owner" checks atomic. They are the only Lua the platform sends.
export const RENEW_SCRIPT = "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('pexpire',KEYS[1],ARGV[2]) else return 0 end";
export const RELEASE_SCRIPT = "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end";

/**
 * Coordination port on Redis. Counters, leases, the cache and the list of running processes live in Redis, so every
 * API instance sees the same numbers. Keys are prefixed, so several deployments can share one Redis.
 * Proven against a protocol-faithful stand-in (tests/helpers/fake-redis.mjs), NOT against a real Redis server.
 * @param {{ url?: string, prefix?: string, commandTimeoutMs?: number, client?: { command(args: any[]): Promise<any>, close(): Promise<void> } }} options
 */
export function createRedisCoordinator({ url, prefix = 'vap:', commandTimeoutMs = 2000, client = createRespClient({ url, commandTimeoutMs }) }) {
  const k = (kind, key) => `${prefix}${kind}:${key}`;
  const cmd = (...args) => client.command(args);

  async function windowTtl(key, windowMs) {
    let ttl = await cmd('PTTL', key);
    if (ttl < 0) { await cmd('PEXPIRE', key, windowMs); ttl = windowMs; } // a counter whose expiry was lost must not live for ever
    return ttl;
  }

  const leases = {
    async acquire(name, owner, ttlMs) {
      const key = k('ls', name);
      if ((await cmd('SET', key, owner, 'NX', 'PX', ttlMs)) === 'OK') return true;
      return (await cmd('GET', key)) === owner ? (await cmd('EVAL', RENEW_SCRIPT, 1, key, owner, ttlMs)) === 1 : false;
    },
    async renew(name, owner, ttlMs) { return (await cmd('EVAL', RENEW_SCRIPT, 1, k('ls', name), owner, ttlMs)) === 1; },
    async release(name, owner) { return (await cmd('EVAL', RELEASE_SCRIPT, 1, k('ls', name), owner)) === 1; },
    async holder(name) { return (await cmd('GET', k('ls', name))) ?? null; },
  };

  async function scan(pattern) {
    const found = [];
    let cursor = '0';
    do {
      const [next, keys] = await cmd('SCAN', cursor, 'MATCH', pattern, 'COUNT', 200);
      cursor = String(next); found.push(...keys);
    } while (cursor !== '0');
    return found;
  }

  return {
    driver: 'redis',
    shared: true,
    counters: {
      async hit(key, limit, windowMs = 60_000) {
        const rk = k('rl', key);
        const count = await cmd('INCR', rk);
        if (count === 1) await cmd('PEXPIRE', rk, windowMs);
        const ttl = await windowTtl(rk, windowMs);
        return { allowed: count <= limit, limit, remaining: Math.max(limit - count, 0), retryAfterSeconds: Math.max(Math.ceil(ttl / 1000), 1) };
      },
      async peek(key, limit) {
        const rk = k('rl', key);
        const [raw, ttl] = [await cmd('GET', rk), await cmd('PTTL', rk)];
        if (raw === null || ttl <= 0) return { limit, remaining: limit, used: 0, resetsInSeconds: 0 };
        const count = Number(raw);
        return { limit, remaining: Math.max(limit - count, 0), used: Math.min(count, limit), resetsInSeconds: Math.max(Math.ceil(ttl / 1000), 1) };
      },
    },
    leases: { ...leases, runExclusive: (name, owner, ttlMs, fn, options) => runExclusive(leases, name, owner, ttlMs, fn, options) },
    cache: {
      async get(key) { const raw = await cmd('GET', k('ca', key)); return raw === null ? null : JSON.parse(raw); },
      async set(key, value, ttlMs) { await cmd('SET', k('ca', key), JSON.stringify(value), 'PX', ttlMs); },
      async del(key) { await cmd('DEL', k('ca', key)); },
    },
    presence: {
      async beat(id, info, ttlMs) { await cmd('SET', k('pr', id), JSON.stringify({ ...info, seenAtMs: Date.now() }), 'PX', ttlMs); },
      async leave(id) { await cmd('DEL', k('pr', id)); },
      async list() {
        const keys = await scan(`${prefix}pr:*`);
        const out = [];
        for (const key of keys) {
          const raw = await cmd('GET', key);
          if (raw === null) continue;
          const { seenAtMs, ...info } = JSON.parse(raw);
          out.push({ id: key.slice(`${prefix}pr:`.length), ...info, seenAt: new Date(seenAtMs).toISOString() });
        }
        return out.sort((a, b) => a.id.localeCompare(b.id));
      },
    },
    async ping() { if ((await cmd('PING')) !== 'PONG') throw new Error('unexpected reply to PING'); },
    async prune() { return 0; }, // Redis expires keys itself
    async close() { await client.close(); },
  };
}
