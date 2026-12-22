import http from 'node:http';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { createCoordinator, createErrorReporter, createHealth, createLogger, createMetrics, createObjectStore, createQueue } from './common/platform.mjs';
import { VERSION } from './common/version.mjs';
import { systemClock } from './common/clock.mjs';
import { createDatabase } from './storage/memory-database.mjs';
import { createRouter } from './http/router.mjs';
import { createRequestHandler } from './http/pipeline.mjs';
import { createAuditModule } from './modules/audit/index.mjs';
import { createUsersModule } from './modules/users/index.mjs';
import { createBusinessesModule } from './modules/businesses/index.mjs';
import { createMembersModule } from './modules/members/index.mjs';
import { createAuthModule } from './modules/auth/index.mjs';
import { createPermissionsModule } from './modules/permissions/index.mjs';
import { createObservabilityModule } from './modules/observability/index.mjs';
import { createWebsitesModule } from './modules/websites/index.mjs';
import { createApiKeysModule } from './modules/api-keys/index.mjs';
import { createOutboxModule } from './modules/outbox/index.mjs';
import { createDeadLettersModule } from './modules/dead-letters/index.mjs';
import { createEventsModule } from './modules/events/index.mjs';
import { createOrdersModule } from './modules/orders/index.mjs';
import { createWebhooksModule } from './modules/webhooks/index.mjs';
import { createIntegrationsModule } from './modules/integrations/index.mjs';
import { createCustomersModule } from './modules/customers/index.mjs';
import { createContactPolicyModule } from './modules/contact-policy/index.mjs';
import { createVoiceStudioModule } from './modules/voice-studio/index.mjs';
import { createProvidersModule } from './modules/providers/index.mjs';
import { createCampaignsModule } from './modules/campaigns/index.mjs';
import { createUsageModule } from './modules/usage/index.mjs';
import { createCallsModule } from './modules/calls/index.mjs';
import { createAgentsModule } from './modules/agents/index.mjs';
import { createMonitorModule } from './modules/monitor/index.mjs';
import { createAlertsModule } from './modules/alerts/index.mjs';
import { createMessagingModule } from './modules/messaging/index.mjs';
import { createNotificationsModule } from './modules/notifications/index.mjs';
import { createTicketsModule } from './modules/tickets/index.mjs';
import { createWorkflowsModule } from './modules/workflows/index.mjs';
import { createRetentionModule } from './modules/retention/index.mjs';
import { createAiAgentModule } from './modules/ai-agent/index.mjs';
import { createMailModule } from './modules/mail/index.mjs';
import { createBillingModule } from './modules/billing/index.mjs';
import { createOnboardingModule } from './modules/onboarding/index.mjs';
import { createInvitationsModule } from './modules/invitations/index.mjs';
import { createAccountRecoveryModule } from './modules/account-recovery/index.mjs';
import { createSupportModule } from './modules/support/index.mjs';
import { createStatusModule } from './modules/status/index.mjs';
import { createDeveloperModule } from './modules/developer/index.mjs';
import { createRoutingModule } from './modules/routing/index.mjs';
import { createContactCenterModule } from './modules/contact-center/index.mjs';
import { createConnectorsModule } from './modules/connectors/index.mjs';
import { createInsightsModule } from './modules/insights/index.mjs';
import { createLanguagesModule } from './modules/languages/index.mjs';
import { createMarketplaceModule } from './modules/marketplace/index.mjs';
import { createClusterModule } from './modules/cluster/index.mjs';

const MAINTENANCE_EVERY_MS = 5 * 60_000;

/**
 * Compose the modular monolith. Modules never import each other; they reach one another through `core.services`.
 * Construction order matters only for eager wiring; cross-module calls are resolved at call time.
 *
 * @param {ReturnType<import('./common/platform.mjs').loadConfig>} config
 * @param {{ clock?: any, logger?: any, db?: any, queue?: any, objectStore?: any, coordinator?: any }} [overrides]
 */
export async function createApp(config, overrides = {}) {
  const clock = overrides.clock ?? systemClock;
  const logger = overrides.logger ?? createLogger({ level: config.logLevel });
  const metrics = createMetrics();
  const health = createHealth();
  const errors = createErrorReporter({ logger, metrics, includeStack: !config.strict });
  const db = overrides.db ?? createDatabase(config.store);
  const queue = overrides.queue ?? (await createQueue({ driver: config.queue.driver, redisUrl: config.queue.redisUrl }, { clock: { now: () => clock.nowMs() } }));

  const objectStore = overrides.objectStore ?? await createObjectStore(config.storage);
  const degradedGauge = metrics.gauge('coordination_degraded', '1 while the shared state driver is unreachable and this process counts on its own');
  const coordinator = overrides.coordinator ?? createCoordinator({ ...config.coordination, instances: config.cluster.instances }, {
    clock: { nowMs: () => clock.nowMs() },
    onChange: (state) => { degradedGauge.set({}, state.degraded ? 1 : 0); (state.degraded ? logger.error : logger.info)('shared state driver changed', { degraded: state.degraded, error: state.error }); },
  });
  const instance = { id: config.cluster.instanceId ?? `${os.hostname()}-${randomUUID().slice(0, 8)}`, startedAt: new Date(clock.nowMs()).toISOString(), version: VERSION };
  const core = { config, clock, logger, metrics, health, errors, db, queue, objectStore, coordinator, instance, draining: false, services: {}, streams: new Set() };
  if (config.secrets.ephemeral) logger.warn('APP_SECRET_KEY is not set: using a temporary key. Two-step verification secrets will not survive a restart');

  const modules = [
    createAuditModule(core), createUsersModule(core), createBusinessesModule(core), createMembersModule(core),
    createAuthModule(core), createPermissionsModule(core), createObservabilityModule(core),
    // Phase 2: integration and event layer
    createWebsitesModule(core), createApiKeysModule(core), createOutboxModule(core), createDeadLettersModule(core),
    createEventsModule(core), createOrdersModule(core), createWebhooksModule(core), createIntegrationsModule(core),
    // Phase 3: reliable voice MVP
    createCustomersModule(core), createContactPolicyModule(core), createVoiceStudioModule(core), createProvidersModule(core),
    createCampaignsModule(core), createUsageModule(core), createCallsModule(core),
    // Phase 4: agents and operations
    createAgentsModule(core), createMonitorModule(core), createAlertsModule(core), createRetentionModule(core),
    // Phase 5: workflow platform, messaging, support tickets and staff notifications
    createMessagingModule(core), createNotificationsModule(core), createTicketsModule(core), createWorkflowsModule(core),
    // Phase 6: the AI voice agent
    createAiAgentModule(core),
    // Phase 7: multi-business SaaS (plans and billing, onboarding and verification, invitations, account recovery, support, status page, developer portal)
    createMailModule(core), createBillingModule(core), createOnboardingModule(core), createInvitationsModule(core), createAccountRecoveryModule(core),
    createSupportModule(core), createStatusModule(core), createDeveloperModule(core),
    // Phase 8: provider routing and failover, and the advanced contact center
    createRoutingModule(core), createContactCenterModule(core),
    // Phase 8 part 2: connectors (CRM, ERP, payment, shipping, store and team chat systems) and the inbound webhook
    createConnectorsModule(core),
    // Phase 8 part 3: advanced analytics and optimization (business intelligence, best-time and retry advice, script experiments, anomalies, forecasts)
    createInsightsModule(core),
    // Phase 8 part 4: regional language support and the workflow marketplace
    createLanguagesModule(core),
    createMarketplaceModule(core),
    // Phase 8 part 5: high availability and scale (what is running, shared state health)
    createClusterModule(core),
  ];
  const router = createRouter();
  for (const module of modules) for (const route of module.routes) router.add(route);
  core.router = router; // read by the developer portal to describe the live routes
  // Reference data is written once, even when several instances start at the same moment (a rolling update starts them one by one, a restart of all at once).
  await coordinator.leases.runExclusive('startup:seed', instance.id, 30_000, async () => {
    await core.services.billing.seed();
    await core.services.marketplace.seed();
  }, { waitMs: 60_000 });

  health.register('store', () => db.ping());
  health.register('queue', () => queue.ping());
  health.register('storage', () => objectStore.ping());
  health.register('coordination', () => coordinator.ping(), { critical: false }); // down means degraded: the platform keeps working on per-process counters

  const handler = createRequestHandler(core, router);
  const server = http.createServer(handler);
  server.requestTimeout = config.http.requestTimeoutMs;
  server.headersTimeout = Math.min(config.http.requestTimeoutMs, 10_000);
  server.keepAliveTimeout = 5_000;

  queue.process('system.maintenance', async () => {
    const sessions = await core.services.auth.sessions.purgeExpired();
    const challenges = await core.services.auth.mfa.purgeExpiredChallenges();
    await coordinator.prune(); await core.services.auth.service.failures.prune();
    logger.debug('maintenance complete', { sessionsPurged: sessions, challengesPurged: challenges });
  });

  let workersStarted = false;
  let workerNames = null;
  let serving = false;
  let closing = false;
  let heartbeat = null;
  const roleNow = () => (serving ? (workersStarted ? 'api+workers' : 'api') : `worker:${(workerNames ?? ['all']).join('+')}`);
  const beat = () => coordinator.presence.beat(instance.id, {
    role: roleNow(), version: instance.version, startedAt: instance.startedAt, host: os.hostname(), pid: process.pid, draining: core.draining, inflight: handler.inflight(),
    store: config.store.driver, queue: config.queue.driver, coordination: config.coordination.driver, environment: config.appEnv,
  }, config.cluster.presenceTtlMs).catch((error) => logger.warn('heartbeat failed', { err: error.message }));
  const startHeartbeat = () => {
    if (heartbeat) return;
    void beat();
    heartbeat = setInterval(() => { void beat(); }, config.cluster.heartbeatMs);
    heartbeat.unref?.();
  };
  const app = {
    core, router, server,

    /** Queue consumers and periodic jobs of the integration layer. Runs in the API process by default, or alone in apps/webhook-worker. */
    /** @param {{ only?: string[] }} [options] */
    async startWorkers(options = {}) {
      const { only } = options;
      if (workersStarted) return;
      workersStarted = true;
      workerNames = options.only ?? null;
      startHeartbeat();
      const want = (name) => !only || only.includes(name);
      if (want('outbox')) await core.services.outbox.start();
      if (want('webhooks')) {
        await core.services.webhooks.start();
        await core.services.connectors.start();
        queue.process('integrations.flush', async () => { await core.services.apikeys.flushUsage(); });
        await queue.repeat('integrations.flush', 60_000);
      }
      if (want('calls')) { await core.services.calls.start(); await core.services.aiAgent.start(); }
      if (want('ops')) { await core.services.alerts.start(); await core.services.insights.start(); await core.services.retention.start(); await core.services.billing.start(); await core.services.support.start(); }
      if (want('workflows')) await core.services.workflows.start();
      logger.info('workers started', { outbox: want('outbox'), webhooks: want('webhooks'), calls: want('calls'), ops: want('ops'), workflows: want('workflows') });
    },

    async listen(port = config.http.port, host = config.http.host) {
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve(undefined)); });
      await queue.repeat('system.maintenance', MAINTENANCE_EVERY_MS);
      serving = true;
      if (config.workers.inApi) await app.startWorkers();
      startHeartbeat();
      const address = /** @type {import('node:net').AddressInfo} */ (server.address());
      logger.info('api listening', { host: address.address, port: address.port, env: config.appEnv, store: config.store.driver, queue: config.queue.driver });
      return address;
    },

    /** First step of a shutdown: report "not ready" and wait, so the load balancer stops sending traffic before the listener closes. */
    async drain() {
      if (core.draining) return;
      core.draining = true;
      await beat();
      logger.info('draining', { delayMs: config.http.drainDelayMs });
      if (config.http.drainDelayMs > 0) await new Promise((resolve) => { setTimeout(resolve, config.http.drainDelayMs); });
    },

    /** Graceful shutdown: report not ready, stop accepting connections, let in-flight requests finish, drain the queue, flush the store. */
    async close() {
      if (closing) return;
      closing = true;
      await app.drain();
      if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
      await coordinator.presence.leave(instance.id).catch(() => {});
      logger.info('shutdown started', { inflight: handler.inflight() });
      for (const stream of [...core.streams]) stream.close(); // live monitor streams end first, otherwise they would hold the server open
      await new Promise((resolve) => {
        const force = setTimeout(() => { server.closeAllConnections(); resolve(undefined); }, config.http.shutdownGraceMs);
        force.unref?.();
        server.close(() => { clearTimeout(force); resolve(undefined); });
        server.closeIdleConnections();
      });
      await core.services.apikeys.flushUsage();
      await queue.close();
      if (!overrides.coordinator) await coordinator.close();
      await db.close();
      logger.info('shutdown complete');
    },
  };
  return app;
}
