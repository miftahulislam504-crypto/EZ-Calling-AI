/** Read-only view over the running processes (reported through the coordination port), the queue and the health checks. */
export function createClusterService(core) {
  const { config, clock, coordinator, queue, health, instance } = core;

  return {
    async overview() {
      const now = clock.nowMs();
      const [reported, stats, ready] = await Promise.all([coordinator.presence.list(), queue.stats(), health.ready()]);
      const instances = reported.map((p) => ({
        id: p.id, role: p.role, version: p.version, host: p.host, pid: p.pid, environment: p.environment, startedAt: p.startedAt, lastSeenAt: p.seenAt,
        lastSeenSecondsAgo: Math.max(Math.round((now - Date.parse(p.seenAt)) / 1000), 0), draining: Boolean(p.draining), inflight: p.inflight ?? 0,
        store: p.store, queue: p.queue, coordination: p.coordination, isThisInstance: p.id === instance.id,
      }));
      const apiInstances = instances.filter((i) => i.role.startsWith('api'));
      const versions = [...new Set(instances.map((i) => i.version))].sort();
      const shared = coordinator.status ? coordinator.status() : { driver: coordinator.driver, shared: coordinator.shared, degraded: false, since: null, lastError: null, fallbackCalls: 0, recoveries: 0 };

      /** @type {{ level: 'critical' | 'warning' | 'info', kind: string, message: string }[]} */
      const attention = [];
      if (shared.degraded) attention.push({ level: 'critical', kind: 'coordination_degraded', message: `The shared state service is unreachable since ${shared.since}. Each instance now counts rate limits and sign-in failures on its own, so limits are looser than configured. Calls and sign-in keep working. Last error: ${shared.lastError}.` });
      if (!coordinator.shared && config.cluster.instances > 1) attention.push({ level: 'critical', kind: 'coordination_not_shared', message: 'More than one instance is expected, but the shared state driver is the in-process one. Rate limits, lockouts and the list on this page cover only this instance.' });
      if (config.cluster.instances > 0 && coordinator.shared && apiInstances.length < config.cluster.instances) attention.push({ level: 'warning', kind: 'instances_missing', message: `${config.cluster.instances} API instances are expected, ${apiInstances.length} are reporting. An instance may be down or still starting.` });
      if (apiInstances.length > config.cluster.instances && coordinator.shared) attention.push({ level: 'info', kind: 'instances_extra', message: `${apiInstances.length} API instances are reporting, ${config.cluster.instances} expected. This is normal during a rolling update.` });
      if (versions.length > 1) attention.push({ level: 'warning', kind: 'version_skew', message: `Instances run ${versions.length} versions (${versions.join(', ')}). Normal during a rolling update; a problem if it lasts.` });
      if (instances.some((i) => i.draining)) attention.push({ level: 'info', kind: 'draining', message: 'An instance is draining and will stop soon.' });
      if (stats.dead > 0) attention.push({ level: 'warning', kind: 'dead_jobs', message: `${stats.dead} background jobs failed all their attempts. Open the failure queue.` });
      if (stats.oldestWaitingAgeSeconds > 120) attention.push({ level: 'warning', kind: 'queue_backlog', message: `The oldest waiting background job is ${Math.round(stats.oldestWaitingAgeSeconds)} seconds old. Workers may be stopped or too few.` });
      if (!instances.some((i) => i.role.includes('worker') || i.role === 'api+workers')) attention.push({ level: 'critical', kind: 'no_workers', message: 'No process reports running background workers. Calls will not be placed and webhooks will not be delivered.' });

      return {
        generatedAt: new Date(now).toISOString(),
        thisInstance: instance.id,
        expectedApiInstances: config.cluster.instances,
        instances, versions,
        coordination: shared,
        store: { driver: config.store.driver },
        queue: { driver: config.queue.driver, waiting: stats.waiting, delayed: stats.delayed, active: stats.active, dead: stats.dead, oldestWaitingAgeSeconds: Math.round(stats.oldestWaitingAgeSeconds) },
        components: Object.fromEntries(Object.entries(ready.checks).map(([name, c]) => [name, { status: c.status, latencyMs: c.latencyMs }])),
        limits: { maxInFlight: config.http.maxInFlight, drainDelayMs: config.http.drainDelayMs, heartbeatMs: config.cluster.heartbeatMs, presenceTtlMs: config.cluster.presenceTtlMs },
        attention,
      };
    },
  };
}
