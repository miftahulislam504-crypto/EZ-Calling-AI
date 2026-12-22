// In-process building blocks of the coordination port. They are synchronous and keep their state in one process.
// The memory driver wraps them; the resilient wrapper uses one as the fallback when the shared driver is unreachable.

/** Fixed-window request counters (per key, per window). */
export function createWindowCounters({ clock }) {
  const windows = new Map();
  return {
    check(key, limit, windowMs = 60_000) {
      const now = clock.nowMs();
      let w = windows.get(key);
      if (!w || now >= w.resetAt) { w = { count: 0, resetAt: now + windowMs }; windows.set(key, w); }
      w.count += 1;
      return { allowed: w.count <= limit, limit, remaining: Math.max(limit - w.count, 0), retryAfterSeconds: Math.max(Math.ceil((w.resetAt - now) / 1000), 1) };
    },
    /** Current window without counting a request (status screens). */
    peek(key, limit) {
      const now = clock.nowMs();
      const w = windows.get(key);
      if (!w || now >= w.resetAt) return { limit, remaining: limit, used: 0, resetsInSeconds: 0 };
      return { limit, remaining: Math.max(limit - w.count, 0), used: Math.min(w.count, limit), resetsInSeconds: Math.max(Math.ceil((w.resetAt - now) / 1000), 1) };
    },
    prune() { const now = clock.nowMs(); for (const [k, w] of windows) if (now >= w.resetAt) windows.delete(k); return windows.size; },
    size: () => windows.size,
  };
}

/** Named leases: one owner at a time, expiring on their own so a crashed owner never blocks the others for ever. */
export function createLeaseTable({ clock }) {
  const leases = new Map();
  const live = (name) => { const l = leases.get(name); if (l && l.expiresAt <= clock.nowMs()) { leases.delete(name); return null; } return l ?? null; };
  return {
    acquire(name, owner, ttlMs) { const l = live(name); if (l && l.owner !== owner) return false; leases.set(name, { owner, expiresAt: clock.nowMs() + ttlMs }); return true; },
    renew(name, owner, ttlMs) { const l = live(name); if (!l || l.owner !== owner) return false; l.expiresAt = clock.nowMs() + ttlMs; return true; },
    release(name, owner) { const l = live(name); if (!l || l.owner !== owner) return false; leases.delete(name); return true; },
    holder(name) { return live(name)?.owner ?? null; },
    prune() { for (const name of [...leases.keys()]) live(name); return leases.size; },
  };
}

/** Small key and value cache with an expiry per entry. Values are JSON, so the memory and the Redis drivers behave the same. */
export function createTtlCache({ clock }) {
  const items = new Map();
  return {
    get(key) { const i = items.get(key); if (!i) return null; if (i.expiresAt <= clock.nowMs()) { items.delete(key); return null; } return JSON.parse(i.json); },
    set(key, value, ttlMs) { items.set(key, { json: JSON.stringify(value), expiresAt: clock.nowMs() + ttlMs }); },
    del(key) { items.delete(key); },
    prune() { const now = clock.nowMs(); for (const [k, i] of items) if (i.expiresAt <= now) items.delete(k); return items.size; },
  };
}

/** Who is running: each process reports itself now and then; a process that stops reporting drops out after its time to live. */
export function createPresenceTable({ clock }) {
  const items = new Map();
  return {
    beat(id, info, ttlMs) { items.set(id, { json: JSON.stringify(info), seenAt: clock.nowMs(), expiresAt: clock.nowMs() + ttlMs }); },
    leave(id) { items.delete(id); },
    list() {
      const now = clock.nowMs();
      const out = [];
      for (const [id, i] of items) { if (i.expiresAt <= now) { items.delete(id); continue; } out.push({ id, ...JSON.parse(i.json), seenAt: new Date(i.seenAt).toISOString() }); }
      return out.sort((a, b) => a.id.localeCompare(b.id));
    },
  };
}
