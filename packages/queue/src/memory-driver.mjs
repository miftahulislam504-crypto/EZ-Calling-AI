import { randomUUID } from 'node:crypto';

/**
 * In-process queue implementing the QueueDriver port: delayed jobs, retries with backoff,
 * idempotent job ids, dead-letter list, concurrency limits and graceful close.
 * Used for local development and tests; the BullMQ driver implements the same port for Redis.
 *
 * @param {{ clock?: { now(): number }, autoStart?: boolean, pollMs?: number, onEvent?: (event: { type: string, job: any }) => void }} [options]
 */
export function createMemoryQueue({ clock = { now: () => Date.now() }, autoStart = true, pollMs = 200, onEvent = () => {} } = {}) {
  const jobs = new Map(); // id -> job
  const handlers = new Map(); // name -> { fn, concurrency, active }
  const repeats = [];
  let timer = null;
  let closed = false;
  const counters = { completed: 0, failed: 0 };

  const backoffDelay = (job) => {
    const { type = 'exponential', delayMs = 1000 } = job.backoff ?? {};
    return type === 'fixed' ? delayMs : delayMs * 2 ** (job.attempt - 1);
  };

  async function run(job, handler) {
    job.state = 'active';
    job.attempt += 1;
    handler.active += 1;
    try {
      await handler.fn({ id: job.id, name: job.name, data: structuredClone(job.data), attempt: job.attempt, maxAttempts: job.attempts });
      jobs.delete(job.id);
      counters.completed += 1;
      onEvent({ type: 'completed', job });
    } catch (error) {
      job.lastError = error instanceof Error ? error.message.slice(0, 500) : 'failed';
      counters.failed += 1;
      if (job.attempt < job.attempts) {
        job.state = 'waiting';
        job.runAt = clock.now() + backoffDelay(job);
        onEvent({ type: 'retry', job });
      } else {
        job.state = 'dead';
        job.deadAt = clock.now();
        onEvent({ type: 'dead', job });
      }
    } finally { handler.active -= 1; }
  }

  const api = {
    /** @returns {{ id: string, name: string, duplicate: boolean }} */
    /** @param {string} name @param {any} [data] @param {{ delayMs?: number, attempts?: number, backoff?: { type: string, delayMs: number }, jobId?: string, priority?: number }} [options] */
    add(name, data = {}, { delayMs = 0, attempts = 3, backoff, jobId, priority = 0 } = {}) {
      if (closed) throw new Error('queue is closed');
      const id = jobId ?? randomUUID();
      if (jobs.has(id)) return { id, name, duplicate: true };
      const now = clock.now();
      jobs.set(id, { id, name, data: structuredClone(data), state: 'waiting', attempt: 0, attempts, backoff, priority, createdAt: now, runAt: now + delayMs, lastError: null });
      return { id, name, duplicate: false };
    },

    process(name, fn, { concurrency = 1 } = {}) {
      handlers.set(name, { fn, concurrency, active: 0 });
      if (autoStart && !timer && !closed) { timer = setInterval(() => { void api.tick(); }, pollMs); timer.unref?.(); }
    },

    /** Enqueue `name` every `everyMs`. The slot-based job id prevents duplicates when several processes repeat the same job. */
    repeat(name, everyMs, data = {}, options = {}) {
      repeats.push({ name, everyMs, data, options, lastSlot: -1 });
      void api.tick();
    },

    /** Start every due job. Returns the number started. */
    async tick() {
      const now = clock.now();
      for (const r of repeats) {
        const slot = Math.floor(now / r.everyMs);
        if (slot !== r.lastSlot) { r.lastSlot = slot; api.add(r.name, r.data, { ...r.options, jobId: `${r.name}:repeat:${slot}` }); }
      }
      const due = [...jobs.values()].filter((j) => j.state === 'waiting' && j.runAt <= now).sort((a, b) => b.priority - a.priority || a.runAt - b.runAt);
      const started = [];
      for (const job of due) {
        const handler = handlers.get(job.name);
        if (!handler || handler.active >= handler.concurrency) continue;
        started.push(run(job, handler));
      }
      await Promise.all(started);
      return started.length;
    },

    /** Resolve when nothing is active and nothing is due (test helper). */
    async idle(maxRounds = 50) {
      for (let i = 0; i < maxRounds; i += 1) { if ((await api.tick()) === 0) return; }
    },

    stats() {
      const now = clock.now();
      const all = [...jobs.values()];
      const waiting = all.filter((j) => j.state === 'waiting' && j.runAt <= now);
      return {
        waiting: waiting.length,
        delayed: all.filter((j) => j.state === 'waiting' && j.runAt > now).length,
        active: all.filter((j) => j.state === 'active').length,
        dead: all.filter((j) => j.state === 'dead').length,
        completed: counters.completed,
        failedAttempts: counters.failed,
        oldestWaitingAgeSeconds: waiting.length ? Math.max(...waiting.map((j) => now - j.runAt)) / 1000 : 0,
      };
    },

    deadLetters: () => [...jobs.values()].filter((j) => j.state === 'dead').map(({ id, name, attempt, lastError, deadAt, data }) => ({ id, name, attempts: attempt, lastError, deadAt, data })),

    /** Move a dead job back to waiting with a fresh attempt budget (authorised replay; the caller audits it). */
    retryDead(id) {
      const job = jobs.get(id);
      if (!job || job.state !== 'dead') return false;
      Object.assign(job, { state: 'waiting', attempt: 0, runAt: clock.now(), lastError: null });
      return true;
    },

    async ping() { if (closed) throw new Error('queue is closed'); },

    /** Stop accepting work, then wait for active jobs to finish (graceful shutdown). */
    async close({ timeoutMs = 5000 } = {}) {
      closed = true;
      if (timer) clearInterval(timer);
      timer = null;
      const deadline = Date.now() + timeoutMs;
      while ([...jobs.values()].some((j) => j.state === 'active') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    },
  };
  return api;
}
