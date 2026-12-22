import { AppError, safeEqual } from '../../common/platform.mjs';
import { VERSION } from '../../common/version.mjs';

const LOOPBACK = new Set(['127.0.0.1', '::1']);

export function createObservabilityModule(core) {
  const { config, health, metrics, queue, clock } = core;
  const startedAt = clock.nowMs();
  const gauges = {
    uptime: metrics.gauge('process_uptime_seconds', 'Process uptime in seconds'),
    rss: metrics.gauge('process_resident_memory_bytes', 'Resident memory'),
    heap: metrics.gauge('process_heap_used_bytes', 'Heap in use'),
    jobs: metrics.gauge('queue_jobs', 'Queue jobs by state', ['state']),
    oldest: metrics.gauge('queue_oldest_waiting_job_age_seconds', 'Age of the oldest waiting job'),
  };

  const authorizedForDetail = (req) => {
    const header = String(req.headers.authorization ?? '');
    return Boolean(config.metricsToken) && header.startsWith('Bearer ') && safeEqual(header.slice(7), config.metricsToken);
  };

  async function refreshGauges() {
    const mem = process.memoryUsage();
    gauges.uptime.set({}, Math.round((clock.nowMs() - startedAt) / 1000));
    gauges.rss.set({}, mem.rss);
    gauges.heap.set({}, mem.heapUsed);
    const s = await queue.stats();
    for (const state of ['waiting', 'delayed', 'active', 'dead']) gauges.jobs.set({ state }, s[state]);
    gauges.oldest.set({}, s.oldestWaitingAgeSeconds);
  }

  return {
    name: 'observability',
    routes: [
      {
        method: 'GET', path: '/health/live', summary: 'Liveness probe', tags: ['Operations'], auth: 'public', raw: true,
        async handler() { return { body: health.live() }; },
      },
      {
        method: 'GET', path: '/health/ready', summary: 'Readiness probe (dependency checks)', tags: ['Operations'], auth: 'public', raw: true,
        async handler({ req }) {
          // A draining instance is not ready, so the load balancer sends new traffic to the others while this one finishes what it has.
          if (core.draining) return { status: 503, body: { status: 'draining' } };
          const report = await health.ready();
          const detailed = authorizedForDetail(req);
          return { status: report.status === 'down' ? 503 : 200, body: detailed ? report : { status: report.status } };
        },
      },
      {
        method: 'GET', path: '/metrics', summary: 'Prometheus metrics', tags: ['Operations'], auth: 'public', raw: true,
        async handler({ req, ip }) {
          const allowed = config.metricsToken ? authorizedForDetail(req) : !config.strict && LOOPBACK.has(ip);
          if (!allowed) throw new AppError('NOT_FOUND');
          await refreshGauges();
          return { raw: metrics.render(), contentType: 'text/plain; version=0.0.4; charset=utf-8' };
        },
      },
      {
        method: 'GET', path: '/system/status', summary: 'Platform status for signed-in users', tags: ['Operations'], allowPasswordChangePending: false,
        async handler() {
          const report = await health.ready();
          const stats = await queue.stats();
          return {
            body: {
              status: report.status, version: VERSION, environment: config.appEnv, uptimeSeconds: Math.round((clock.nowMs() - startedAt) / 1000),
              components: Object.fromEntries(Object.entries(report.checks).map(([name, c]) => [name, { status: c.status, latencyMs: c.latencyMs }])),
              queue: { driver: config.queue.driver, waiting: stats.waiting, delayed: stats.delayed, active: stats.active, dead: stats.dead },
              store: { driver: config.store.driver },
              coordination: { driver: config.coordination.driver, ...(core.coordinator.status ? { degraded: core.coordinator.status().degraded } : {}) },
            },
          };
        },
      },
    ],
  };
}
