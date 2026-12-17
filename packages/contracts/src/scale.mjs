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
