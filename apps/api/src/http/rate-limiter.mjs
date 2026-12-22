/**
 * Request limiting on top of the coordination port (core.coordinator). With the Redis driver the counters are shared by every
 * API instance; with the memory driver they count in one process. Sign-in lockouts are not here: they are kept in the database
 * (modules/auth/auth.lockouts.mjs), because they are a security control that must not depend on a cache.
 */
export function createSharedRateLimiter({ coordinator }) {
  return {
    /** Count one request in the current window. */
    check: (key, limit, windowMs = 60_000) => coordinator.counters.hit(key, limit, windowMs),
    /** Current window without counting a request (status screens). */
    peek: (key, limit) => coordinator.counters.peek(key, limit),
  };
}
