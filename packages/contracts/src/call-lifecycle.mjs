// Server-side call state machine (plan section 8.1) and call vocabulary (plan sections 8.2, 9, 11.2).
// The transition table is the only place that says which call state may follow which. Provider callbacks never write a state directly:
// they are translated into a trigger and applied through this table, so a late or repeated callback cannot move a call backwards.

export const CALL_STATES = Object.freeze([
  'SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'COMPLETED', 'NO_ANSWER', 'BUSY', 'FAILED', 'TRANSFER_PENDING', 'TRANSFERRED', 'CANCELLED',
]);
export const CALL_INITIAL_STATE = 'SCHEDULED';
export const CALL_TERMINAL_STATES = Object.freeze(['COMPLETED', 'TRANSFERRED', 'FAILED', 'CANCELLED']);
/** States in which a provider call may exist (an attempt is running). */
export const CALL_ACTIVE_STATES = Object.freeze(['QUEUED', 'SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'TRANSFER_PENDING']);
/** States in which the call is waiting for a worker or for the next attempt time. */
export const CALL_WAITING_STATES = Object.freeze(['SCHEDULED']);

/** @typedef {{ from: string, to: string, trigger: string, actor: 'platform' | 'provider' | 'customer' }} CallTransition */

/** @type {readonly CallTransition[]} */
export const CALL_TRANSITIONS = Object.freeze([
  { from: 'SCHEDULED', to: 'QUEUED', trigger: 'claimed', actor: 'platform' },
  { from: 'SCHEDULED', to: 'CANCELLED', trigger: 'cancelled', actor: 'platform' },
  { from: 'SCHEDULED', to: 'FAILED', trigger: 'stopped', actor: 'platform' },
  { from: 'QUEUED', to: 'SUBMITTING', trigger: 'submitting', actor: 'platform' },
  { from: 'QUEUED', to: 'SCHEDULED', trigger: 'deferred', actor: 'platform' },
  { from: 'QUEUED', to: 'CANCELLED', trigger: 'cancelled', actor: 'platform' },
  { from: 'QUEUED', to: 'FAILED', trigger: 'stopped', actor: 'platform' },
  { from: 'SUBMITTING', to: 'RINGING', trigger: 'provider_accepted', actor: 'platform' },
  { from: 'SUBMITTING', to: 'RINGING', trigger: 'call_ringing', actor: 'provider' },
  { from: 'SUBMITTING', to: 'ANSWERED', trigger: 'call_answered', actor: 'provider' },
  { from: 'SUBMITTING', to: 'NO_ANSWER', trigger: 'no_answer', actor: 'provider' },
  { from: 'SUBMITTING', to: 'BUSY', trigger: 'busy', actor: 'provider' },
  { from: 'SUBMITTING', to: 'FAILED', trigger: 'provider_failed', actor: 'provider' },
  { from: 'SUBMITTING', to: 'FAILED', trigger: 'provider_rejected', actor: 'platform' },
  { from: 'SUBMITTING', to: 'SCHEDULED', trigger: 'provider_unavailable', actor: 'platform' },
  { from: 'SUBMITTING', to: 'SCHEDULED', trigger: 'retry_scheduled', actor: 'platform' },
  { from: 'SUBMITTING', to: 'FAILED', trigger: 'retries_exhausted', actor: 'platform' },
  { from: 'SUBMITTING', to: 'CANCELLED', trigger: 'cancelled', actor: 'platform' },
  { from: 'RINGING', to: 'ANSWERED', trigger: 'call_answered', actor: 'provider' },
  { from: 'RINGING', to: 'NO_ANSWER', trigger: 'no_answer', actor: 'provider' },
  { from: 'RINGING', to: 'BUSY', trigger: 'busy', actor: 'provider' },
  { from: 'RINGING', to: 'FAILED', trigger: 'provider_failed', actor: 'provider' },
  { from: 'RINGING', to: 'SCHEDULED', trigger: 'retry_scheduled', actor: 'platform' },
  { from: 'RINGING', to: 'FAILED', trigger: 'retries_exhausted', actor: 'platform' },
  { from: 'RINGING', to: 'CANCELLED', trigger: 'cancelled', actor: 'platform' },
  { from: 'ANSWERED', to: 'IN_PROGRESS', trigger: 'ivr_started', actor: 'platform' },
  { from: 'ANSWERED', to: 'SCHEDULED', trigger: 'retry_scheduled', actor: 'platform' },
  { from: 'ANSWERED', to: 'FAILED', trigger: 'retries_exhausted', actor: 'platform' },
  { from: 'ANSWERED', to: 'CANCELLED', trigger: 'cancelled', actor: 'platform' },
  { from: 'IN_PROGRESS', to: 'COMPLETED', trigger: 'response_recorded', actor: 'customer' },
  { from: 'IN_PROGRESS', to: 'TRANSFER_PENDING', trigger: 'transfer_requested', actor: 'customer' },
  { from: 'IN_PROGRESS', to: 'SCHEDULED', trigger: 'retry_scheduled', actor: 'platform' },
  { from: 'IN_PROGRESS', to: 'FAILED', trigger: 'retries_exhausted', actor: 'platform' },
  { from: 'IN_PROGRESS', to: 'FAILED', trigger: 'audio_unavailable', actor: 'platform' },
  { from: 'IN_PROGRESS', to: 'CANCELLED', trigger: 'cancelled', actor: 'platform' },
  { from: 'TRANSFER_PENDING', to: 'TRANSFERRED', trigger: 'transfer_connected', actor: 'provider' },
  { from: 'TRANSFER_PENDING', to: 'COMPLETED', trigger: 'transfer_failed_fallback', actor: 'platform' },
  { from: 'TRANSFER_PENDING', to: 'CANCELLED', trigger: 'cancelled', actor: 'platform' },
  { from: 'NO_ANSWER', to: 'SCHEDULED', trigger: 'retry_scheduled', actor: 'platform' },
  { from: 'NO_ANSWER', to: 'FAILED', trigger: 'retries_exhausted', actor: 'platform' },
  { from: 'BUSY', to: 'SCHEDULED', trigger: 'retry_scheduled', actor: 'platform' },
  { from: 'BUSY', to: 'FAILED', trigger: 'retries_exhausted', actor: 'platform' },
]);

/** The transition that `trigger` causes from `from`, or null when it is not allowed. */
export const findCallTransition = (from, trigger) => CALL_TRANSITIONS.find((t) => t.from === from && t.trigger === trigger) ?? null;
export const isTerminalCallState = (state) => CALL_TERMINAL_STATES.includes(state);

/** Provider outcome of one attempt (what the telephone network did). Kept apart from the customer response (rule R-09). */
export const PROVIDER_OUTCOMES = Object.freeze(['answered', 'no_answer', 'busy', 'failed', 'rejected', 'invalid_number', 'cancelled', 'provider_error']);
/** What the customer did (keypad or hang-up). Only the first three are decisions. */
export const CUSTOMER_RESPONSES = Object.freeze(['confirm', 'agent', 'cancel_request', 'invalid_input', 'no_input', 'hangup']);
export const DECISIVE_RESPONSES = Object.freeze(['confirm', 'agent', 'cancel_request']);
/** How a whole call (all attempts) ended. */
export const FINAL_OUTCOMES = Object.freeze([
  'confirmed', 'agent_transferred', 'agent_callback', 'cancellation_requested', 'unreached', 'no_response', 'stopped', 'blocked', 'cancelled', 'needs_review', 'fallback_played',
]);

export const KEYPAD = Object.freeze({ '1': 'confirm', '2': 'agent', '3': 'cancel_request' });

/** Why a call was held back, blocked or stopped before dialing (pre-call checks E-01 to E-10 in docs/phase-0/03). */
export const CHECK_IDS = Object.freeze({
  'E-01': 'Order is no longer waiting for confirmation',
  'E-02': 'Another confirmation call is already active for this order',
  'E-03': 'Phone number is not valid',
  'E-04': 'No consent is recorded for this purpose',
  'E-05': 'Customer is on the suppression list',
  'E-06': 'Quiet hours or outside the calling window',
  'E-07': 'Attempt limit or minimum gap not satisfied',
  'E-08': 'Customer contact limit reached',
  'E-09': 'Budget or concurrency limit reached',
  'E-10': 'Calling is paused',
});

export const CALL_EVENT_TYPES = Object.freeze(['state_change', 'provider_event', 'dtmf', 'ivr', 'check', 'note']);
export const CONSENT_PURPOSES = Object.freeze(['transactional', 'promotional']);
export const CONSENT_BASES = Object.freeze(['order_relationship', 'explicit_checkout', 'explicit_api', 'explicit_dashboard', 'other']);
export const SUPPRESSION_REASONS = Object.freeze(['opt_out', 'do_not_call', 'complaint', 'invalid_number', 'manual']);
export const SUPPRESSION_SCOPES = Object.freeze(['all', 'non_essential']);

/** Default retry policy (owner decision OD-02: three attempts, thirty minutes apart). Gaps are minutes per failure reason. */
export const DEFAULT_RETRY_POLICY = Object.freeze({
  maxAttempts: 3,
  gapMinutes: Object.freeze({ no_answer: 30, busy: 15, no_input: 30, invalid_input: 30, hangup: 30 }),
});

/** Default contact policy. Quiet hours 23:00 to 07:00 are the owner's decision (OD-04, legal confirmation pending). */
export const DEFAULT_CONTACT_POLICY = Object.freeze({
  quietStart: '23:00', quietEnd: '07:00',
  workingHoursEnabled: false, workingDays: Object.freeze([0, 1, 2, 3, 4, 5, 6]), workingStart: '09:00', workingEnd: '21:00', holidays: Object.freeze([]),
  dailyCapPerCustomer: 4, weeklyCapPerCustomer: 12, minGapMinutes: 15, maxConcurrentCalls: 5, dailyBudgetMinor: null,
  requireExplicitConsent: false,
});

export const CAMPAIGN_KINDS = Object.freeze(['order_confirmation', 'workflow']);
export const CAMPAIGN_STATUSES = Object.freeze(['draft', 'active', 'paused']);
export const DEFAULT_CONFIRMATION_DELAY_MINUTES = 60;
