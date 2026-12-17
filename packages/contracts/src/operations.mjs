// Agents, transfer routing, alerts, incidents and data retention (plan sections 4.8, 8.1, 12.3, 15.2, 16). Phase 4: agent and operations.
// The agent state machine lives here as one transition table, like the call state machine: nothing writes an agent state directly.

export const AGENT_STATES = Object.freeze(['OFFLINE', 'AVAILABLE', 'RINGING', 'BUSY', 'WRAP_UP']);
export const AGENT_STATUSES = Object.freeze(['active', 'archived']);

/** @typedef {{ from: string, to: string, trigger: string, actor: 'agent' | 'platform' | 'provider' | 'customer' }} AgentTransition */

/** @type {readonly AgentTransition[]} */
export const AGENT_TRANSITIONS = Object.freeze([
  { from: 'OFFLINE', to: 'AVAILABLE', trigger: 'go_online', actor: 'agent' },
  { from: 'AVAILABLE', to: 'OFFLINE', trigger: 'go_offline', actor: 'agent' },
  { from: 'AVAILABLE', to: 'RINGING', trigger: 'transfer_offered', actor: 'platform' },
  { from: 'RINGING', to: 'BUSY', trigger: 'transfer_connected', actor: 'provider' },
  { from: 'RINGING', to: 'AVAILABLE', trigger: 'transfer_missed', actor: 'provider' },
  { from: 'RINGING', to: 'AVAILABLE', trigger: 'transfer_abandoned', actor: 'customer' },
  { from: 'BUSY', to: 'WRAP_UP', trigger: 'call_ended', actor: 'provider' },
  { from: 'BUSY', to: 'AVAILABLE', trigger: 'call_ended_no_wrap_up', actor: 'provider' },
  { from: 'WRAP_UP', to: 'AVAILABLE', trigger: 'wrap_up_done', actor: 'agent' },
  { from: 'WRAP_UP', to: 'OFFLINE', trigger: 'go_offline', actor: 'agent' },
  { from: 'RINGING', to: 'AVAILABLE', trigger: 'reset', actor: 'platform' },
  { from: 'BUSY', to: 'AVAILABLE', trigger: 'reset', actor: 'platform' },
  { from: 'WRAP_UP', to: 'AVAILABLE', trigger: 'reset', actor: 'platform' },
]);

/** The transition that `trigger` causes from `from`, or null when it is not allowed. */
export const findAgentTransition = (from, trigger) => AGENT_TRANSITIONS.find((t) => t.from === from && t.trigger === trigger) ?? null;

export const ROUTING_STRATEGIES = Object.freeze(['round_robin', 'least_busy']);
export const TRANSFER_TARGET_KINDS = Object.freeze(['agent', 'fallback_number', 'campaign_number']);
export const TRANSFER_STATUSES = Object.freeze(['ringing', 'connected', 'completed', 'no_answer', 'busy', 'failed', 'abandoned']);

/**
 * Transfer routing defaults (plan 4.8, initial scope). The callback due time after a failed transfer is the owner's decision: 60 minutes.
 * Agents are tried in turn (up to maxAgentsPerCall), then the fallback number, then the campaign's customer care number, then a callback request.
 */
export const DEFAULT_ROUTING_POLICY = Object.freeze({
  strategy: 'round_robin', ringTimeoutSeconds: 25, maxAgentsPerCall: 3, wrapUpSeconds: 30, fallbackNumber: null, useCampaignNumber: true, callbackDelayMinutes: 60,
});

export const DEFAULT_AGENT_SCHEDULE = Object.freeze({ enabled: false, days: Object.freeze([0, 1, 2, 3, 4, 5, 6]), start: '09:00', end: '21:00' });

// ---- alerts and incidents (plan 16.2, 16.3)

export const INCIDENT_SEVERITIES = Object.freeze(['info', 'warning', 'critical']);
export const INCIDENT_STATUSES = Object.freeze(['open', 'acknowledged', 'resolved']);
export const INCIDENT_EVENT_TYPES = Object.freeze(['opened', 'updated', 'acknowledged', 'note', 'resolved', 'reopened']);

/**
 * Alert rules evaluated for every workspace once a minute. `defaults` are the thresholds when the workspace has not changed them.
 * `evaluated: false` marks rules the plan lists that cannot be evaluated by the application: they are named here so none is dropped.
 */
export const ALERT_RULES = Object.freeze([
  { id: 'provider_outage', label: 'Voice provider outage', severity: 'critical', evaluated: true, description: 'A provider account failed repeatedly and its circuit breaker is open.', defaults: { enabled: true } },
  { id: 'call_failure_spike', label: 'Call failure spike', severity: 'critical', evaluated: true, description: 'A large share of recent attempts failed on the network or at the provider.', defaults: { enabled: true, windowMinutes: 30, minAttempts: 5, failureShare: 0.5 } },
  { id: 'queue_backlog', label: 'Queue backlog', severity: 'warning', evaluated: true, description: 'Calls are due but nothing is dialing them (workers stopped, or limits are too low).', defaults: { enabled: true, overdueMinutes: 10, overdueCalls: 1 } },
  { id: 'low_provider_balance', label: 'Low provider balance', severity: 'critical', evaluated: true, description: 'A provider account that reports a balance is running low. Needs an adapter that can read the balance.', defaults: { enabled: true, thresholdMinor: 50_000 } },
  { id: 'abnormal_spend', label: 'Abnormal spending', severity: 'warning', evaluated: true, description: 'Today costs much more than the recent daily average.', defaults: { enabled: true, multiplier: 2.5, minimumMinor: 10_000, minAttempts: 10 } },
  { id: 'budget_threshold', label: 'Daily budget nearly used', severity: 'warning', evaluated: true, description: 'Spending reached the warning share of the daily budget (it turns critical when the budget is used up).', defaults: { enabled: true, warnShare: 0.8 } },
  { id: 'webhook_failures', label: 'Webhook delivery failures', severity: 'warning', evaluated: true, description: 'Deliveries to your website keep failing or an endpoint circuit is open.', defaults: { enabled: true, windowMinutes: 60, failedDeliveries: 3 } },
  { id: 'call_volume_limit', label: 'Call volume over the limit', severity: 'warning', evaluated: true, description: 'More attempts in the last hour than the limit you set.', defaults: { enabled: true, maxAttemptsPerHour: 300 } },
  { id: 'unauthorized_api_activity', label: 'Unauthorized API activity', severity: 'critical', evaluated: true, description: 'Many integration requests were rejected in the last hour.', defaults: { enabled: true, windowMinutes: 60, rejectedRequests: 50 } },
  { id: 'callbacks_overdue', label: 'Callbacks overdue', severity: 'warning', evaluated: true, description: 'Customers asked for customer care and nobody called back in time.', defaults: { enabled: true, overdueMinutes: 30 } },
  { id: 'database_or_cache_outage', label: 'Database or cache outage', severity: 'critical', evaluated: false, description: 'Watched by the monitoring stack (health endpoints and metrics), because the application cannot record an incident while its own database is down. See infrastructure/monitoring.', defaults: { enabled: true } },
  { id: 'ai_handoff_or_error_spike', label: 'AI handoff or error spike', severity: 'warning', evaluated: true, description: 'Many recent AI conversations were handed to a person for a reason the customer did not ask for (not understood, no approved answer, identity not confirmed), or the language model failed.', defaults: { enabled: true, windowMinutes: 60, minConversations: 5, handoffShare: 0.6, errorShare: 0.2 } },
]);
export const ALERT_RULE_IDS = Object.freeze(ALERT_RULES.map((r) => r.id));
export const EVALUATED_ALERT_RULES = Object.freeze(ALERT_RULES.filter((r) => r.evaluated));

// ---- data retention, export and erasure (plan 4.4, 15.2)

/**
 * Proposed retention periods. Automatic purging is OFF until the owner turns it on, because it cannot be undone and the legal retention
 * periods are not confirmed yet (compliance question C-13 and following in docs/phase-0/06). Purging redacts personal data and keeps the records.
 */
export const DEFAULT_RETENTION_POLICY = Object.freeze({ enabled: false, eventPayloadDays: 90, orderPersonalDataDays: 365, customerInactiveDays: 730 });
export const RETENTION_LIMITS = Object.freeze({ minDays: 7, maxDays: 3650 });
export const DATA_REQUEST_KINDS = Object.freeze(['export', 'erasure']);
export const ERASED_NAME = 'Erased customer';

/** Operational limits of the live monitor. */
export const MONITOR = Object.freeze({ streamIntervalSeconds: 5, maxStreamsPerUser: 4, heartbeatSeconds: 15, longCallSeconds: 600, overdueJobSeconds: 120 });
