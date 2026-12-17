/**
 * A worker in its own process must share the queue and the database with the API process.
 * The in-process drivers (memory queue, memory or file store) are private to one process, so a separate worker would see no jobs
 * and, with the file store, could corrupt data. Refuse to start rather than run silently idle.
 * @param {{ queue: { driver: string }, store: { driver: string } }} config
 * @returns {string[]} reasons the worker cannot start (empty when it can)
 */
export function sharedBackendProblems(config) {
  const problems = [];
  if (config.queue.driver === 'memory') problems.push('QUEUE_DRIVER=memory is private to one process. Use a shared queue (bullmq) so the API and the worker see the same jobs');
  if (['memory', 'file'].includes(config.store.driver)) problems.push(`STORE_DRIVER=${config.store.driver} is private to one process. Use the shared database (postgres) so the API and the worker see the same records`);
  return problems;
}
