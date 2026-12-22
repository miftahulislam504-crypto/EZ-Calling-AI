import { createHmac, randomUUID } from 'node:crypto';

/**
 * Consecutive-failure lockouts, kept in the database (the source of truth): the same on every instance, still there after a
 * restart, and unaffected by a Redis outage. Only a keyed hash of what was submitted is stored, never an email or an address.
 * Callers key by the submitted email whether or not an account exists, so a lockout answer never reveals which accounts are real.
 *
 * PostgreSQL adapter: `recordFailure` reads and then writes one row, so it must lock the row (or use one upsert statement),
 * otherwise two instances could count two failures as one (decision D8-68).
 */
export function createLockoutStore({ db, clock, secret, maxFailures, lockoutMs }) {
  const hashOf = (key) => createHmac('sha256', secret).update(`lockout:${key}`).digest('hex');
  const rowOf = (hash) => db.table('auth_lockouts').findOne((r) => r.key_hash === hash);
  const iso = (ms) => new Date(ms).toISOString();

  return {
    async lockedForSeconds(key) {
      const until = rowOf(hashOf(key))?.locked_until;
      const left = until ? Date.parse(until) - clock.nowMs() : 0;
      return left > 0 ? Math.ceil(left / 1000) : 0;
    },
    /** @returns {Promise<boolean>} true when the key is locked after this failure */
    async recordFailure(key, max = maxFailures) {
      const hash = hashOf(key);
      return db.transaction(async () => {
        const now = clock.nowMs();
        const row = rowOf(hash);
        const expired = row?.locked_until && Date.parse(row.locked_until) <= now;
        const stale = row && !row.locked_until && now - Date.parse(row.last_failure_at) > lockoutMs * 2; // old failures are forgotten
        const count = (row && !expired && !stale ? row.failure_count : 0) + 1;
        const locked = count >= max;
        const values = { failure_count: count, locked_until: locked ? iso(now + lockoutMs) : null, last_failure_at: iso(now), updated_at: iso(now) };
        if (row) db.table('auth_lockouts').update(row.id, values);
        else db.table('auth_lockouts').insert({ id: randomUUID(), key_hash: hash, created_at: iso(now), ...values });
        return locked;
      });
    },
    async reset(key) {
      const hash = hashOf(key);
      if (!rowOf(hash)) return; // a successful sign-in with no earlier failure writes nothing
      await db.transaction(async () => { const row = rowOf(hash); if (row) db.table('auth_lockouts').delete(row.id); });
    },
    /** Remove rows that no longer count. */
    async prune() {
      const now = clock.nowMs();
      const old = (r) => now - Date.parse(r.last_failure_at) > lockoutMs * 2 && !(r.locked_until && Date.parse(r.locked_until) > now);
      const found = db.table('auth_lockouts').find(old);
      if (found.length) await db.transaction(async () => { for (const r of found) db.table('auth_lockouts').delete(r.id); });
      return found.length;
    },
  };
}
