import { API_KEY_SCOPES, CURRENT_SCHEMA_VERSION, ENVIRONMENTS, INBOUND_EVENTS, OUTBOUND_EVENTS, OUTBOUND_SAMPLES, SCHEMA_VERSIONS, SIGNATURE_SPEC, TEST_EVENT_TYPE } from '../../common/platform.mjs';

const RANK = { fail: 3, warn: 2, ok: 1, idle: 0 };

/** Integration health monitor (plan section 4.2) and the developer catalog shown in the dashboard. */
export function createIntegrationsService(core) {
  const { services, clock } = core;

  const service = {
    /** Platform-to-business events for other modules (calls, workflows). Records the event in the outbox and starts the relay. */
    publish: (input) => services.outbox.publish(input),

    catalog() {
      return {
        apiVersion: 'v1', basePath: '/api/v1', schemaVersions: SCHEMA_VERSIONS, currentSchemaVersion: CURRENT_SCHEMA_VERSION, environments: ENVIRONMENTS,
        inboundEvents: Object.entries(INBOUND_EVENTS).map(([type, description]) => ({ type, description })),
        outboundEvents: [TEST_EVENT_TYPE, ...Object.keys(OUTBOUND_EVENTS)].map((type) => ({ type, description: type === TEST_EVENT_TYPE ? 'Sent by the test event sender.' : OUTBOUND_EVENTS[type], sample: OUTBOUND_SAMPLES[type] })),
        scopes: API_KEY_SCOPES, signature: SIGNATURE_SPEC,
        endpoints: [
          { method: 'POST', path: '/api/v1/events', scope: 'events:write', summary: 'Submit a business event' },
          { method: 'POST', path: '/api/v1/orders', scope: 'orders:write', summary: 'Create or sync an order' },
          { method: 'PATCH', path: '/api/v1/orders/{id}', scope: 'orders:write', summary: 'Update an order' },
          { method: 'POST', path: '/api/v1/orders/{id}/cancel', scope: 'orders:write', summary: 'Cancel an order, or record a cancellation request' },
          { method: 'GET', path: '/api/v1/orders/{id}', scope: 'orders:read', summary: 'Read an order' },
          { method: 'GET', path: '/api/v1/integrations/health', scope: 'health:read', summary: 'Check the connection' },
        ],
      };
    },

    health(businessId) {
      const websites = services.websites.list(businessId);
      const endpoints = services.webhooks.listEndpoints(businessId, {});
      const events = services.events.stats(businessId, 24);
      const deliveries = services.webhooks.stats(businessId, 24);
      const usage = services.apikeys.usageTotals(businessId, 24);
      const outbox = services.outbox.stats(businessId);
      const openDeadLetters = services.deadLetters.openCount(businessId);
      const activeKeys = websites.reduce((total, w) => total + w.activeKeys, 0);
      const failing = endpoints.filter((e) => e.circuitOpenUntil || e.consecutiveFailures >= 3);
      const paused = endpoints.filter((e) => e.status === 'paused');

      const checks = [
        { id: 'websites', label: 'Websites', status: websites.some((w) => w.status === 'active') ? 'ok' : 'idle', detail: websites.length ? `${websites.length} registered` : 'No website registered yet' },
        { id: 'keys', label: 'API keys', status: activeKeys ? 'ok' : 'idle', detail: activeKeys ? `${activeKeys} active` : 'No active API key' },
        {
          id: 'events', label: 'Inbound events (24h)', status: events.failed ? 'warn' : events.received ? 'ok' : 'idle',
          detail: events.received ? `${events.received} received, ${events.failed} failed, ${events.rejected} rejected, ${events.duplicates} duplicate` : 'No events received',
        },
        { id: 'rate', label: 'Rate limiting (24h)', status: usage.rateLimited ? 'warn' : usage.requests ? 'ok' : 'idle', detail: usage.requests ? `${usage.requests} requests, ${usage.rateLimited} limited` : 'No API traffic' },
        {
          id: 'endpoints', label: 'Webhook endpoints', status: failing.length ? 'fail' : paused.length ? 'warn' : endpoints.length ? 'ok' : 'idle',
          detail: failing.length ? `${failing.length} failing` : paused.length ? `${paused.length} paused` : endpoints.length ? `${endpoints.length} healthy` : 'No endpoint registered',
        },
        {
          id: 'deliveries', label: 'Webhook deliveries (24h)', status: deliveries.successRate === null ? (deliveries.total ? 'ok' : 'idle') : deliveries.successRate < 0.5 ? 'fail' : deliveries.successRate < 0.95 ? 'warn' : 'ok',
          detail: deliveries.total ? `${deliveries.delivered} delivered, ${deliveries.retrying} retrying, ${deliveries.dead} failed` : 'No deliveries',
        },
        { id: 'outbox', label: 'Event relay', status: outbox.failed ? 'fail' : outbox.oldestPendingAgeSeconds > 120 ? 'warn' : 'ok', detail: outbox.pending ? `${outbox.pending} waiting, oldest ${outbox.oldestPendingAgeSeconds}s` : 'Queue is empty' },
        { id: 'deadletters', label: 'Needs attention', status: openDeadLetters ? 'warn' : 'ok', detail: openDeadLetters ? `${openDeadLetters} item(s) failed and can be replayed` : 'Nothing waiting' },
      ];
      const worst = checks.reduce((max, c) => (RANK[c.status] > RANK[max] ? c.status : max), 'idle');
      // Housekeeping checks (relay, dead letters) are green on an empty workspace. Nothing is connected until a key exists and something has happened.
      const connected = activeKeys > 0 && (events.received > 0 || endpoints.length > 0 || deliveries.total > 0);
      const status = worst === 'fail' ? 'failing' : worst === 'warn' ? 'degraded' : !connected ? 'idle' : 'healthy';
      return { status, checkedAt: clock.now().toISOString(), checks, events, deliveries, usage, outbox, openDeadLetters, failingEndpoints: failing.map((e) => ({ id: e.id, url: e.url, consecutiveFailures: e.consecutiveFailures, circuitOpenUntil: e.circuitOpenUntil })) };
    },
  };
  return service;
}
