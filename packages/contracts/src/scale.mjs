// Phase 8: scale and ecosystem (plan sections 4.8, 6.3, 13.2, 13.3, 20). Constants shared by the API and the dashboard.
// Provider routing and the advanced contact center live here; later Phase 8 parts add their own catalogs to this file.

// ---- Multi-provider routing (plan 6.3)

/** How the members of a route are ordered for one call. The first member that is healthy, has capacity and has every needed capability is used. */
export const ROUTE_STRATEGIES = Object.freeze(['priority', 'lowest_cost', 'best_health', 'weighted']);
export const ROUTE_STRATEGY_LABELS = Object.freeze({
  priority: 'Priority order',
  lowest_cost: 'Lowest estimated cost',
  best_health: 'Best recent health',
  weighted: 'Weighted share',
});
export const ROUTE_STATUSES = Object.freeze(['active', 'paused']);
/** The consent purposes a route member may carry (a provider with restricted caller ID may only be cleared for transactional calls). */
export const ROUTE_PURPOSES = Object.freeze(['transactional', 'promotional']);
export const ROUTE_LIMITS = Object.freeze({ maxMembers: 10, maxRoutesPerEnvironment: 10, healthWindowHours: 24, minHealthSample: 10, costSampleSeconds: 60 });
/** Capabilities a route may demand of its members (the seven keys of plan 6.2 that matter for choosing a route). */
export const ROUTE_REQUIRES = Object.freeze(['supportsDtmf', 'supportsTts', 'supportsAudioPlayback', 'supportsTransfer', 'supportsMediaStreaming', 'supportsRecording', 'supportsCallerIdSelection']);

// ---- Advanced contact center (plan 4.8)

/** Optional agent-side features of a provider adapter. Not among the seven capability keys of plan 6.2 (like speechInput in Phase 6). */
export const AGENT_FEATURES = Object.freeze(['warmTransfer', 'softphone']);

/** off: skills are ignored. prefer: agents with the needed skills are offered the call first, anyone else after them. require: only agents with the skills are offered it. */
export const SKILL_MODES = Object.freeze(['off', 'prefer', 'require']);
export const SKILL_LEVELS = Object.freeze({ min: 1, max: 5 });
export const SKILL_LIMITS = Object.freeze({ maxSkills: 40, maxPerAgent: 12 });

export const DISPOSITION_CATEGORIES = Object.freeze(['resolved', 'follow_up', 'callback', 'escalate', 'no_contact', 'other']);
export const DISPOSITION_CATEGORY_LABELS = Object.freeze({
  resolved: 'Resolved', follow_up: 'Follow-up needed', callback: 'Callback promised', escalate: 'Escalated', no_contact: 'No contact', other: 'Other',
});
/** Codes every workspace starts with. They can be renamed or turned off, never deleted, so history keeps its meaning. */
export const DEFAULT_DISPOSITIONS = Object.freeze([
  { code: 'resolved', label: 'Resolved on the call', category: 'resolved', requiresNote: false },
  { code: 'follow_up', label: 'Follow-up needed', category: 'follow_up', requiresNote: true },
  { code: 'callback_promised', label: 'Callback promised', category: 'callback', requiresNote: true },
  { code: 'escalated', label: 'Escalated to a supervisor', category: 'escalate', requiresNote: true },
  { code: 'wrong_person', label: 'Wrong person or wrong number', category: 'no_contact', requiresNote: false },
  { code: 'customer_dropped', label: 'Customer hung up', category: 'no_contact', requiresNote: false },
]);
export const NOTE_LIMITS = Object.freeze({ maxLength: 1000, perCall: 30 });

export const QUEUE_STATUSES = Object.freeze(['waiting', 'connected', 'callback_requested', 'abandoned', 'timed_out']);
export const QUEUE_DEFAULTS = Object.freeze({
  enabled: false, maxWaitSeconds: 90, announceEverySeconds: 20, offerCallbackKey: true, callbackKey: '1', skillMode: 'off', warmTransfer: 'off',
  whisperEnabled: true, requireDisposition: false, softphoneEnabled: false, screenPopFields: ['customer', 'order', 'history'],
});
export const QUEUE_LIMITS = Object.freeze({ maxWaitSeconds: { min: 15, max: 600 }, announceEverySeconds: { min: 10, max: 120 } });
export const SCREEN_POP_FIELDS = Object.freeze(['customer', 'order', 'history', 'tickets', 'ai_summary']);
export const WARM_TRANSFER_MODES = Object.freeze(['off', 'when_supported']);

export const QUALITY_STATUSES = Object.freeze(['draft', 'submitted', 'acknowledged']);
export const QUALITY_LIMITS = Object.freeze({ maxCriteria: 12, maxScore: 5, commentLength: 1000 });
export const DEFAULT_SCORECARD = Object.freeze([
  { key: 'greeting', label: 'Greeting and identification', weight: 1 },
  { key: 'understanding', label: 'Understood the customer need', weight: 2 },
  { key: 'accuracy', label: 'Gave correct information', weight: 2 },
  { key: 'tone', label: 'Polite and clear tone', weight: 1 },
  { key: 'closing', label: 'Clear next step and closing', weight: 1 },
]);

// ---- Connectors and inbound webhooks (plan 4.2 "CRM, ERP, payment and shipping connectors", 4.5 "inbound webhook" trigger)

/** What kind of system a connector talks to. `chat` is a team chat tool that only receives notices (an additional channel for staff). */
export const CONNECTOR_CATEGORIES = Object.freeze(['crm', 'erp', 'payment', 'shipping', 'ecommerce', 'chat', 'other']);
export const CONNECTOR_CATEGORY_LABELS = Object.freeze({
  crm: 'CRM', erp: 'ERP', payment: 'Payment', shipping: 'Shipping and courier', ecommerce: 'Store or website', chat: 'Team chat', other: 'Other system',
});
export const CONNECTOR_STATUSES = Object.freeze(['active', 'paused', 'archived']);
/** How a request from the other system proves who sent it. `platform_signature` is the signed format of plan 11.3 (timestamp and replay window). */
export const CONNECTOR_AUTH_SCHEMES = Object.freeze(['hmac_sha256', 'platform_signature', 'shared_header', 'bearer']);
export const CONNECTOR_AUTH_LABELS = Object.freeze({
  hmac_sha256: 'HMAC SHA-256 of the body in a header', platform_signature: 'Platform signed format (timestamp and replay protection)',
  shared_header: 'Shared secret in a header', bearer: 'Bearer token',
});
/** How the platform proves itself to the other system when it sends a call to it. */
export const CONNECTOR_OUTBOUND_AUTH = Object.freeze(['none', 'bearer', 'header', 'basic']);
export const CONNECTOR_REQUEST_STATUSES = Object.freeze(['processed', 'duplicate', 'ignored', 'invalid', 'failed', 'rejected']);
export const CONNECTOR_DELIVERY_STATUSES = Object.freeze(['pending', 'sending', 'retrying', 'delivered', 'dead', 'cancelled']);
/** The event type a connector uses when a request has no standard platform type. Workflows reach it through the inbound webhook trigger. */
export const CONNECTOR_GENERIC_EVENT = 'connector.event';
export const CONNECTOR_LIMITS = Object.freeze({
  maxPerWorkspace: 20, maxInboundBytes: 262_144, maxStoredPayloadBytes: 65_536, maxNameLength: 80, replayWindowSeconds: 300, maxDeliveryAttempts: 8,
});

// ---- Advanced analytics and optimization (plan 13.2 business intelligence, 13.3 optimization)

/** Periods the insight views can look back over, in days. */
export const INSIGHT_WINDOWS = Object.freeze([7, 14, 30, 60, 90]);
export const INSIGHT_LIMITS = Object.freeze({
  maxProductGroups: 30, maxRulesPerGroup: 10, maxRuleValueLength: 80, maxNameLength: 80, maxDays: 90,
  minSampleBestTime: 30, minSampleRetryGap: 20, minOrdersForRoi: 10, minPricedShareForRoi: 0.9, maxRunningExperiments: 3, forecastDays: 7, forecastHistoryDays: 56,
});

/** How a product group recognises an item of an order: by SKU or by name, at the start, anywhere, or exactly. Orders carry no category, so the workspace defines its own groups. */
export const GROUP_RULE_FIELDS = Object.freeze(['sku', 'name']);
export const GROUP_RULE_OPS = Object.freeze(['starts_with', 'contains', 'equals']);

/** Outcomes that count as a decision made by the customer or by customer care. Same set the operations report uses. */
export const DECISIVE_OUTCOMES = Object.freeze(['confirmed', 'cancellation_requested', 'agent_transferred', 'agent_callback']);

export const SENSITIVITY_LEVELS = Object.freeze(['low', 'normal', 'high']);
export const SENSITIVITY_LABELS = Object.freeze({ low: 'Low: only large changes', normal: 'Normal', high: 'High: smaller changes too' });
export const INSIGHT_DEFAULTS = Object.freeze({ sensitivity: 'normal', anomalyScanEnabled: true, notifyOnAnomaly: true, minSampleBestTime: 30, minSampleRetryGap: 20 });

// ---- Script experiments (plan 13.3 "voice script A/B testing")

export const EXPERIMENT_STATUSES = Object.freeze(['draft', 'running', 'paused', 'concluded']);
export const EXPERIMENT_VARIANTS = Object.freeze(['control', 'challenger']);
export const EXPERIMENT_STOP_REASONS = Object.freeze(['manual', 'target_reached', 'guardrail']);
export const EXPERIMENT_WINNERS = Object.freeze(['control', 'challenger', 'none']);
export const EXPERIMENT_DEFAULTS = Object.freeze({ splitPercent: 50, targetPerArm: 200, guardrailMinPerArm: 50, guardrailPValue: 0.01 });
export const EXPERIMENT_LIMITS = Object.freeze({ splitPercent: { min: 10, max: 90 }, targetPerArm: { min: 30, max: 5000 }, noteLength: 500 });

// ---- Anomaly detection (plan 13.3 "anomaly detection for unusual call cost and failure")

export const ANOMALY_WINDOW_HOURS = 6;
export const ANOMALY_BASELINE_DAYS = 14;
export const ANOMALY_STATUSES = Object.freeze(['open', 'acknowledged', 'resolved']);
export const ANOMALY_SCOPES = Object.freeze(['workspace', 'provider_account']);
/** What is watched, in which direction a change is bad, and the label shown to people. `kind` rate: a share of calls; value: an amount. */
export const ANOMALY_METRICS = Object.freeze({
  provider_failure_rate: { label: 'Network failure rate', kind: 'rate', direction: 'up_is_bad', scope: 'provider_account' },
  submit_refusal_rate: { label: 'Provider refusal or timeout rate', kind: 'rate', direction: 'up_is_bad', scope: 'provider_account' },
  answer_rate: { label: 'Answer rate', kind: 'rate', direction: 'down_is_bad', scope: 'workspace' },
  confirmation_rate: { label: 'Confirmation rate', kind: 'rate', direction: 'down_is_bad', scope: 'workspace' },
  cost_per_answered_call: { label: 'Cost per answered call', kind: 'value', direction: 'up_is_bad', scope: 'provider_account' },
  cost_per_minute: { label: 'Cost per connected minute', kind: 'value', direction: 'up_is_bad', scope: 'provider_account' },
  spend_in_window: { label: 'Spend in the last hours', kind: 'value', direction: 'up_is_bad', scope: 'workspace' },
  average_call_seconds: { label: 'Average connected call length', kind: 'value', direction: 'both', scope: 'workspace' },
});
