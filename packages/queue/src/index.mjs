import { createMemoryQueue } from './memory-driver.mjs';
export { createMemoryQueue } from './memory-driver.mjs';
export { QueueDriverUnavailableError } from './bullmq-driver.mjs';

/**
 * QueueDriver port (all drivers implement the same behaviour):
 *   add(name, data, { delayMs, attempts, backoff, jobId, priority }) -> { id, name, duplicate }
 *   process(name, handler({ id, name, data, attempt, maxAttempts }), { concurrency })
 *   repeat(name, everyMs, data)
 *   stats() -> { waiting, delayed, active, dead, completed, failedAttempts, oldestWaitingAgeSeconds }
 *   deadLetters(), ping(), close()
 * PostgreSQL remains the source of truth; the queue only executes jobs (plan section 22, decision 3).
 */
export async function createQueue(config, options = {}) {
  if (config.driver === 'bullmq') {
    const { createBullmqQueue } = await import('./bullmq-driver.mjs');
    return createBullmqQueue({ redisUrl: config.redisUrl });
  }
  return createMemoryQueue(options);
}
