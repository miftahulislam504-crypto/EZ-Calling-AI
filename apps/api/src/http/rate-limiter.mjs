/** Fixed-window request limiter (per key, per minute). In-memory; a Redis-backed limiter replaces it for multi-process deployments. */
export function createRateLimiter({ clock }) {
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

/**
 * Consecutive-failure tracker with lockout. Keyed by a hash of the submitted email (whether or not the account exists)
 * so the lockout response never reveals which accounts are real.
 */
export function createFailureTracker({ clock, maxFailures, lockoutMs }) {
  const entries = new Map();
  return {
    lockedForSeconds(key) {
      const e = entries.get(key);
      return e?.lockedUntil && e.lockedUntil > clock.nowMs() ? Math.ceil((e.lockedUntil - clock.nowMs()) / 1000) : 0;
    },
    recordFailure(key, max = maxFailures) {
      const now = clock.nowMs();
      const e = entries.get(key) ?? { count: 0, lockedUntil: 0, lastAt: now };
      if (e.lockedUntil && e.lockedUntil <= now) { e.count = 0; e.lockedUntil = 0; }
      e.count += 1; e.lastAt = now;
      if (e.count >= max) e.lockedUntil = now + lockoutMs;
      entries.set(key, e);
      return e.lockedUntil > now;
    },
    reset(key) { entries.delete(key); },
    prune() { const now = clock.nowMs(); for (const [k, e] of entries) if (now - e.lastAt > lockoutMs * 2) entries.delete(k); return entries.size; },
  };
}
