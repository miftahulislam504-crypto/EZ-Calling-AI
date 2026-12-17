// BullMQ driver for the QueueDriver port. NOT VERIFIED: the build environment that produced this file had no
// network access, so `bullmq` and Redis could not be installed or run. Before use, run the shared queue
// contract tests against it (tests/unit/queue-contract.test.mjs describes the behaviour every driver must have).

export class QueueDriverUnavailableError extends Error {
  constructor(message, options) { super(message, options); this.name = 'QueueDriverUnavailableError'; }
}

/**
 * @param {{ redisUrl: string, prefix?: string }} options
 */
export async function createBullmqQueue({ redisUrl, prefix = 'vap' }) {
  let bullmq;
  try { bullmq = await import(/* @vite-ignore */ 'bullmq'.toString()); } catch (cause) {
    throw new QueueDriverUnavailableError('QUEUE_DRIVER=bullmq requires the "bullmq" package. Run npm install after enabling network access.', { cause });
  }
  const { Queue, Worker } = bullmq;
  const connection = { url: redisUrl };
  const queues = new Map();
  const workers = [];
  const queueFor = (name) => {
    if (!queues.has(name)) queues.set(name, new Queue(name, { connection, prefix }));
    return queues.get(name);
  };
  const deadQueue = new Queue('dead-letter', { connection, prefix });

  return {
    /** @param {string} name @param {any} [data] @param {{ delayMs?: number, attempts?: number, backoff?: { type: string, delayMs: number }, jobId?: string, priority?: number }} [options] */
    async add(name, data = {}, { delayMs = 0, attempts = 3, backoff = { type: 'exponential', delayMs: 1000 }, jobId, priority } = {}) {
      const existing = jobId ? await queueFor(name).getJob(jobId) : null;
      if (existing) return { id: jobId, name, duplicate: true };
      const job = await queueFor(name).add(name, data, {
        delay: delayMs, attempts, jobId, priority,
        backoff: { type: backoff.type, delay: backoff.delayMs },
        removeOnComplete: { age: 3600, count: 1000 }, removeOnFail: false,
      });
      return { id: job.id, name, duplicate: false };
    },
    process(name, fn, { concurrency = 1 } = {}) {
      const worker = new Worker(name, async (job) => fn({ id: job.id, name, data: job.data, attempt: job.attemptsMade + 1, maxAttempts: job.opts.attempts ?? 1 }), { connection, prefix, concurrency });
      worker.on('failed', async (job, error) => {
        if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) await deadQueue.add('dead', { name, id: job.id, data: job.data, lastError: error.message.slice(0, 500) });
      });
      workers.push(worker);
    },
    async repeat(name, everyMs, data = {}) {
      await queueFor(name).upsertJobScheduler(`${name}:every`, { every: everyMs }, { name, data });
    },
    async stats() {
      const totals = { waiting: 0, delayed: 0, active: 0, dead: 0, completed: 0, failedAttempts: 0, oldestWaitingAgeSeconds: 0 };
      for (const q of queues.values()) {
        const c = await q.getJobCounts('waiting', 'delayed', 'active', 'completed', 'failed');
        totals.waiting += c.waiting; totals.delayed += c.delayed; totals.active += c.active; totals.completed += c.completed; totals.failedAttempts += c.failed;
      }
      totals.dead = (await deadQueue.getJobCounts('waiting')).waiting;
      return totals;
    },
    async deadLetters() { return (await deadQueue.getJobs(['waiting'], 0, 100)).map((j) => ({ id: j.id, ...j.data })); },
    async ping() { await deadQueue.getJobCounts('waiting'); },
    async close() {
      await Promise.all(workers.map((w) => w.close()));
      await Promise.all([...queues.values(), deadQueue].map((q) => q.close()));
    },
  };
}
