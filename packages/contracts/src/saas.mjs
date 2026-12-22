// Phase 7 (multi-business SaaS) catalog shared by the API and the dashboard: plans, meters, subscription and invoice states,
// business verification, support and the public status page. Prices and quotas here are DEFAULTS for the owner to confirm
// (docs/phase-7/decisions.md, P7-01); the platform administrator can publish new plan versions without a deployment.

/** `private`: one business on its own deployment, no billing or verification gates. `saas`: many businesses, plans and gates are enforced. */
export const SAAS_MODES = Object.freeze(['private', 'saas']);

export const SUBSCRIPTION_STATUSES = Object.freeze(['trialing', 'active', 'past_due', 'suspended', 'cancelled', 'expired']);
/** States in which live calls, messages and new live resources are blocked (the workspace itself stays reachable so the owner can pay or export). */
export const RESTRICTED_SUBSCRIPTION_STATUSES = Object.freeze(['suspended', 'cancelled', 'expired']);
export const BILLING_MODES = Object.freeze(['invoice', 'wallet']);
export const OVERAGE_POLICIES = Object.freeze(['block', 'allow_with_cap', 'allow']);
export const INVOICE_STATUSES = Object.freeze(['open', 'paid', 'void', 'uncollectible']);
export const PAYMENT_STATUSES = Object.freeze(['pending', 'succeeded', 'failed', 'cancelled', 'refunded']);
export const WALLET_KINDS = Object.freeze(['topup', 'invoice_charge', 'refund', 'adjustment']);
export const PLAN_STATUSES = Object.freeze(['active', 'retired']);

/** Plans a business cannot pick for itself. */
export const NON_SELECTABLE_PLAN_KEYS = Object.freeze(['trial', 'internal']);

/**
 * What the usage ledger measures (raw units, from the live environment only) and how a meter turns into the unit a plan prices.
 * Totals are rounded up once per billing period, not once per call, so a customer is never charged a minute for each short call.
 */
export const METERS = Object.freeze({
  call_attempts: { label: 'Call attempts', billUnit: 'call_attempts', divisor: 1, source: 'usage_records' },
  connected_seconds: { label: 'Connected time', billUnit: 'connected_minutes', divisor: 60, source: 'usage_records' },
  ai_conversation_seconds: { label: 'AI conversation time', billUnit: 'ai_minutes', divisor: 60, source: 'ai_usage_records' },
  ai_tokens: { label: 'AI language model tokens', billUnit: 'ai_tokens_thousand', divisor: 1000, source: 'ai_usage_records' },
  stt_seconds: { label: 'Speech recognition time', billUnit: 'stt_minutes', divisor: 60, source: 'ai_usage_records' },
  tts_characters: { label: 'Voice generation characters', billUnit: 'tts_thousand_chars', divisor: 1000, source: 'ai_usage_records' },
  sms_messages: { label: 'SMS messages', billUnit: 'sms_messages', divisor: 1, source: 'messages' },
  whatsapp_messages: { label: 'WhatsApp messages', billUnit: 'whatsapp_messages', divisor: 1, source: 'messages' },
  storage_mb: { label: 'Stored audio', billUnit: 'storage_mb', divisor: 1, source: 'audio_assets', gauge: true },
});
export const METER_IDS = Object.freeze(Object.keys(METERS));

/** The units plans include and price. */
export const BILL_UNITS = Object.freeze({
  call_attempts: { label: 'Call attempts', unit: 'attempts' },
  connected_minutes: { label: 'Connected minutes', unit: 'minutes' },
  ai_minutes: { label: 'AI conversation minutes', unit: 'minutes' },
  ai_tokens_thousand: { label: 'AI tokens', unit: 'thousand tokens' },
  stt_minutes: { label: 'Speech recognition minutes', unit: 'minutes' },
  tts_thousand_chars: { label: 'Voice generation', unit: 'thousand characters' },
  sms_messages: { label: 'SMS messages', unit: 'messages' },
  whatsapp_messages: { label: 'WhatsApp messages', unit: 'messages' },
  storage_mb: { label: 'Stored audio', unit: 'MB' },
});
export const BILL_UNIT_IDS = Object.freeze(Object.keys(BILL_UNITS));

/** Resources a plan caps. `null` means unlimited. */
export const LIMIT_KEYS = Object.freeze({
  seats: 'Team members (including pending invitations)',
  websites: 'Connected websites',
  published_workflows: 'Published workflows',
  agents: 'Agents',
  concurrent_calls: 'Calls at the same time',
});
export const FEATURE_KEYS = Object.freeze({
  ai_agent: 'AI voice assistant',
  own_provider: 'Bring your own voice provider account',
  custom_branding: 'Custom branding',
  workflow_builder: 'Visual workflow builder',
  api_access: 'API and webhooks',
  messaging: 'SMS and WhatsApp',
  priority_support: 'Priority support',
});

const unlimited = (keys) => Object.fromEntries(keys.map((k) => [k, null]));
const allOn = Object.fromEntries(Object.keys(FEATURE_KEYS).map((k) => [k, true]));

/** Default plans, in BDT minor units (paisa). Placeholder prices until the owner confirms them (P7-01). */
export const DEFAULT_PLANS = Object.freeze([
  {
    key: 'trial', name: 'Free trial', description: 'Try the platform in the test environment and place a few real calls after verification.', priceMinor: 0, trialDays: 14, isPublic: true, sortOrder: 0,
    included: { call_attempts: 100, connected_minutes: 30, ai_minutes: 0, ai_tokens_thousand: 0, stt_minutes: 0, tts_thousand_chars: 0, sms_messages: 20, whatsapp_messages: 0, storage_mb: 50 }, overageMinor: {},
    limits: { seats: 3, websites: 1, published_workflows: 2, agents: 2, concurrent_calls: 2 },
    features: { ai_agent: false, own_provider: false, custom_branding: false, workflow_builder: true, api_access: true, messaging: true, priority_support: false },
  },
  {
    key: 'starter', name: 'Starter', description: 'Order confirmation and reminders for a small shop.', priceMinor: 199_900, trialDays: 0, isPublic: true, sortOrder: 10,
    included: { call_attempts: 1000, connected_minutes: 300, ai_minutes: 0, ai_tokens_thousand: 0, stt_minutes: 0, tts_thousand_chars: 0, sms_messages: 200, whatsapp_messages: 0, storage_mb: 500 },
    overageMinor: { call_attempts: 100, connected_minutes: 250, sms_messages: 60, storage_mb: 5 },
    limits: { seats: 5, websites: 1, published_workflows: 5, agents: 5, concurrent_calls: 5 },
    features: { ai_agent: false, own_provider: false, custom_branding: false, workflow_builder: true, api_access: true, messaging: true, priority_support: false },
  },
  {
    key: 'growth', name: 'Growth', description: 'More volume, the AI assistant and your own provider account.', priceMinor: 599_900, trialDays: 0, isPublic: true, sortOrder: 20,
    included: { call_attempts: 4000, connected_minutes: 1200, ai_minutes: 60, ai_tokens_thousand: 400, stt_minutes: 60, tts_thousand_chars: 200, sms_messages: 1000, whatsapp_messages: 500, storage_mb: 2000 },
    overageMinor: { call_attempts: 80, connected_minutes: 200, ai_minutes: 600, ai_tokens_thousand: 150, stt_minutes: 250, tts_thousand_chars: 400, sms_messages: 50, whatsapp_messages: 60, storage_mb: 4 },
    limits: { seats: 15, websites: 3, published_workflows: 20, agents: 20, concurrent_calls: 15 },
    features: { ai_agent: true, own_provider: true, custom_branding: true, workflow_builder: true, api_access: true, messaging: true, priority_support: false },
  },
  {
    key: 'business', name: 'Business', description: 'High volume with priority support.', priceMinor: 1_499_900, trialDays: 0, isPublic: true, sortOrder: 30,
    included: { call_attempts: 15_000, connected_minutes: 4000, ai_minutes: 300, ai_tokens_thousand: 2000, stt_minutes: 300, tts_thousand_chars: 1000, sms_messages: 5000, whatsapp_messages: 2500, storage_mb: 10_000 },
    overageMinor: { call_attempts: 60, connected_minutes: 160, ai_minutes: 500, ai_tokens_thousand: 120, stt_minutes: 200, tts_thousand_chars: 300, sms_messages: 40, whatsapp_messages: 50, storage_mb: 3 },
    limits: { seats: 50, websites: 10, published_workflows: 100, agents: 100, concurrent_calls: 50 },
    features: { ...allOn },
  },
  {
    key: 'internal', name: 'Internal (private deployment)', description: 'No limits and no charges. Used by the owner on a private deployment and assigned by a platform administrator.', priceMinor: 0, trialDays: 0, isPublic: false, sortOrder: 99,
    included: unlimited(BILL_UNIT_IDS), overageMinor: {}, limits: unlimited(Object.keys(LIMIT_KEYS)), features: { ...allOn },
  },
]);

export const TRIAL_PLAN_KEY = 'trial';
export const INTERNAL_PLAN_KEY = 'internal';

export const BILLING_DEFAULTS = Object.freeze({
  invoiceDueDays: 7, graceDays: 7, cancelAfterRestrictedDays: 60, trialWarningDays: 3, usageWarningShares: Object.freeze([0.8, 1]), currency: 'BDT',
  minTopupMinor: 50_000, maxTopupMinor: 50_000_000, taxRateBps: 0, taxLabel: 'VAT',
});

// ---- business profile and verification -------------------------------------------------------------------------------
export const BUSINESS_TYPES = Object.freeze({
  sole_proprietor: 'Sole proprietorship', partnership: 'Partnership', private_limited: 'Private limited company', public_limited: 'Public limited company', ngo: 'Non-profit organisation', other: 'Other',
});
export const VERIFICATION_STATUSES = Object.freeze(['submitted', 'in_review', 'needs_info', 'approved', 'rejected', 'revoked']);
export const ACTIVE_VERIFICATION_STATUSES = Object.freeze(['submitted', 'in_review', 'needs_info']);
/** National identity documents are not collected by default (data minimisation); the owner can decide otherwise (P7-06). */
export const VERIFICATION_DOCUMENT_KINDS = Object.freeze({
  trade_license: 'Trade licence', tax_certificate: 'Tax or VAT registration certificate', incorporation_certificate: 'Certificate of incorporation', authorization_letter: 'Letter of authorisation', other: 'Other supporting document',
});
export const UPLOAD_LIMITS = Object.freeze({
  documentBytes: 600_000, documentsPerRequest: 5, documentTypes: Object.freeze(['application/pdf', 'image/png', 'image/jpeg']), logoBytes: 150_000, logoTypes: Object.freeze(['image/png', 'image/jpeg', 'image/webp']),
});
export const CALLER_ID_STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'revoked']);

/** The guided setup shown to a new workspace. `required` steps must be done before live calls can start. */
export const ONBOARDING_STEPS = Object.freeze([
  { id: 'workspace', label: 'Create your workspace', required: true },
  { id: 'profile', label: 'Complete the business profile', required: true },
  { id: 'verification', label: 'Get the business verified', required: true },
  { id: 'plan', label: 'Choose a plan', required: true },
  { id: 'website', label: 'Connect your website', required: false },
  { id: 'provider', label: 'Add a voice provider for live calls', required: true },
  { id: 'caller_id', label: 'Get your caller ID approved', required: true },
  { id: 'test_call', label: 'Place a test call', required: false },
  { id: 'team', label: 'Invite your team', required: false },
]);

// ---- invitations -----------------------------------------------------------------------------------------------------
export const INVITATION = Object.freeze({ ttlDays: 7, maxPending: 50, statuses: Object.freeze(['pending', 'accepted', 'revoked', 'expired']), maxResends: 5 });
export const ACCOUNT_TOKEN = Object.freeze({ purposes: Object.freeze(['verify_email', 'reset_password']), verifyTtlHours: 48, resetTtlMinutes: 60 });

// ---- support and status page -----------------------------------------------------------------------------------------
export const SUPPORT_CATEGORIES = Object.freeze({ billing: 'Billing and plans', technical: 'Technical problem', verification: 'Business verification', provider: 'Voice provider and caller ID', compliance: 'Compliance and privacy', abuse: 'Report abuse', other: 'Something else' });
export const SUPPORT_PRIORITIES = Object.freeze(['low', 'normal', 'high', 'urgent']);
export const SUPPORT_STATUSES = Object.freeze(['open', 'waiting_on_customer', 'waiting_on_platform', 'resolved', 'closed']);
/** Hours to the first reply by priority. The priority support feature halves them. */
export const SUPPORT_FIRST_RESPONSE_HOURS = Object.freeze({ urgent: 2, high: 8, normal: 24, low: 72 });
export const SUPPORT_AUTO_CLOSE_DAYS = 7;

export const STATUS_COMPONENTS = Object.freeze({
  api: 'API', dashboard: 'Dashboard', voice_calls: 'Voice calls', webhooks: 'Webhook delivery', ai_assistant: 'AI assistant', messaging: 'SMS and WhatsApp', billing: 'Billing and payments',
});
export const STATUS_IMPACTS = Object.freeze(['none', 'minor', 'major', 'critical']);
export const INCIDENT_FLOW = Object.freeze(['investigating', 'identified', 'monitoring', 'resolved']);
export const MAINTENANCE_FLOW = Object.freeze(['scheduled', 'in_progress', 'completed']);

export const EMAIL_KINDS = Object.freeze(['verify_email', 'reset_password', 'invitation', 'invoice_issued', 'payment_received', 'payment_failed', 'trial_ending', 'usage_warning', 'workspace_restricted', 'verification_submitted', 'verification_decision', 'caller_id_submitted', 'caller_id_decision', 'support_reply', 'support_opened', 'staff_notice']);

/** Public API history for the developer portal. Newest first. */
export const API_CHANGELOG = Object.freeze([
  { version: '0.8.0', date: '2026-12-22', changes: ['Added: provider routing across several voice providers, the advanced agent console and additional message channels', 'Added: connected CRM, ERP, ordering and courier systems under /businesses/{businessId}/connectors', 'Added: analytics, forecasting and experiment endpoints under /businesses/{businessId}/insights', 'Added: workflow marketplace and regional language endpoints, and client libraries for calling the API', 'Added: any request can be answered 503 with the error code OVERLOADED and a retry-after header when a server is too busy; wait that long and send it again with the same idempotency key', 'Added: /health/ready answers 503 with status draining while a server is shutting down'] },
  { version: '0.7.0', date: '2026-12-11', changes: ['Added: plans, subscription, usage ledger, invoices, payments and wallet endpoints under /businesses/{businessId}/billing', 'Added: team invitations, business profile, branding, verification and caller ID approval endpoints', 'Added: support requests and a public status feed at /public/status', 'Added: public OpenAPI document at /public/openapi.json and the developer portal', 'Changed: calls and messages in the live environment can be held when a plan quota is used up or a subscription is restricted; the hold reason is plan_quota_exhausted or subscription_restricted'] },
  { version: '0.6.0', date: '2026-12-06', changes: ['Added: AI voice assistant administration, knowledge articles, conversations and evaluation endpoints'] },
  { version: '0.5.0', date: '2026-12-04', changes: ['Added: workflows, versions, runs, schedules, segments, message templates, support tickets and staff notifications'] },
  { version: '0.4.0', date: '2026-12-01', changes: ['Added: agents, live monitor, controls, incidents, cost dashboard, retention, export and erasure endpoints'] },
  { version: '0.3.0', date: '2026-11-29', changes: ['Added: voice provider accounts, campaigns, calls, Voice Studio and the usage ledger', 'Added: platform events call.scheduled, call.started, call.completed, call.failed, agent.requested, callback.scheduled, workflow.completed'] },
  { version: '0.2.0', date: '2026-11-26', changes: ['Added: POST /events, POST /orders, PATCH /orders/{id}, POST /orders/{id}/cancel and GET /integrations/health with API keys and signed webhooks'] },
]);
export const API_VERSIONING_POLICY = Object.freeze([
  'The URL carries the major version (/api/v1). Fields and endpoints are only added inside a major version; nothing is removed or changes meaning.',
  'Event payloads carry schema_version. A new schema version is announced here at least 90 days before the old one stops being accepted.',
  'Deprecated endpoints keep working for at least 6 months and answer with a Deprecation header while they do.',
]);
