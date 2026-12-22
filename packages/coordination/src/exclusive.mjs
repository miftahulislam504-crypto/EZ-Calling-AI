const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }); // not unref'd: the caller is waiting for it

/**
 * Run `fn` while holding the lease `name`. A caller that finds the lease taken waits for it (up to `waitMs`) and then runs
 * too, one after the other, so work that must be done once but is safe to repeat (seeding, migrations of reference data)
 * is never done by two processes at the same moment. The lease is renewed while `fn` runs and released at the end.
 */
export async function runExclusive(leases, name, owner, ttlMs, fn, { waitMs = ttlMs, pollMs = 100 } = {}) {
  const deadline = Date.now() + waitMs;
  while (!(await leases.acquire(name, owner, ttlMs))) {
    if (Date.now() >= deadline) { throw Object.assign(new Error(`lease "${name}" is held by another process`), { code: 'LEASE_BUSY' }); }
    await sleep(pollMs);
  }
  const renew = setInterval(() => { void leases.renew(name, owner, ttlMs).catch(() => {}); }, Math.max(Math.floor(ttlMs / 3), 50));
  renew.unref?.();
  try { return await fn(); } finally { clearInterval(renew); await leases.release(name, owner).catch(() => {}); }
}
