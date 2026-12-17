// Server-side order state machine (plan section 8.1). The transition table is the same one documented in
// docs/phase-0/specs/order-lifecycle.json; tests/contract/order-lifecycle-code.test.mjs keeps the two identical.

export const ORDER_STATES = Object.freeze(['PENDING', 'CONFIRMATION_PENDING', 'CONFIRMED', 'CANCELLATION_REQUESTED', 'CANCELLED', 'PROCESSING', 'SHIPPED', 'DELIVERED']);
export const ORDER_TERMINAL_STATES = Object.freeze(['CANCELLED', 'DELIVERED']);
export const ORDER_INITIAL_STATE = 'PENDING';

/** @typedef {{ from: string, to: string, actor: string, trigger: string }} Transition */

/** @type {readonly Transition[]} */
export const ORDER_TRANSITIONS = Object.freeze([
  { from: 'PENDING', to: 'CONFIRMATION_PENDING', actor: 'platform', trigger: 'confirmation_workflow_started' },
  { from: 'PENDING', to: 'CANCELLED', actor: 'website', trigger: 'order.cancelled' },
  { from: 'PENDING', to: 'CANCELLATION_REQUESTED', actor: 'website', trigger: 'order.cancellation_requested' },
  { from: 'CONFIRMATION_PENDING', to: 'CONFIRMED', actor: 'customer_ivr', trigger: 'dtmf_1' },
  { from: 'CONFIRMATION_PENDING', to: 'CONFIRMED', actor: 'agent', trigger: 'agent_confirmed' },
  { from: 'CONFIRMATION_PENDING', to: 'CANCELLATION_REQUESTED', actor: 'customer_ivr', trigger: 'dtmf_3' },
  { from: 'CONFIRMATION_PENDING', to: 'CANCELLATION_REQUESTED', actor: 'agent', trigger: 'agent_recorded_cancellation_request' },
  { from: 'CONFIRMATION_PENDING', to: 'CANCELLATION_REQUESTED', actor: 'website', trigger: 'order.cancellation_requested' },
  { from: 'CONFIRMATION_PENDING', to: 'CANCELLED', actor: 'website', trigger: 'order.cancelled' },
  { from: 'CANCELLATION_REQUESTED', to: 'CANCELLED', actor: 'business_policy', trigger: 'cancellation_approved' },
  { from: 'CANCELLATION_REQUESTED', to: 'CANCELLED', actor: 'website', trigger: 'order.cancelled' },
  { from: 'CANCELLATION_REQUESTED', to: 'CONFIRMED', actor: 'agent', trigger: 'cancellation_withdrawn' },
  { from: 'CONFIRMED', to: 'CANCELLATION_REQUESTED', actor: 'agent', trigger: 'agent_recorded_cancellation_request' },
  { from: 'CONFIRMED', to: 'CANCELLATION_REQUESTED', actor: 'website', trigger: 'order.cancellation_requested' },
  { from: 'CONFIRMED', to: 'PROCESSING', actor: 'website', trigger: 'order.processing' },
  { from: 'CONFIRMED', to: 'CANCELLED', actor: 'website', trigger: 'order.cancelled' },
  { from: 'PROCESSING', to: 'SHIPPED', actor: 'website', trigger: 'shipment.shipped' },
  { from: 'PROCESSING', to: 'CANCELLED', actor: 'website', trigger: 'order.cancelled' },
  { from: 'SHIPPED', to: 'DELIVERED', actor: 'website', trigger: 'order.delivered' },
]);

/** The transition an actor can make from `from` with `trigger`, or null. */
export const findTransition = (from, actor, trigger) => ORDER_TRANSITIONS.find((t) => t.from === from && t.actor === actor && t.trigger === trigger) ?? null;

/** Inbound website event types that ask for a lifecycle transition. Other order events only update details. */
export const WEBSITE_TRANSITION_TRIGGERS = Object.freeze(['order.cancelled', 'order.cancellation_requested', 'order.processing', 'shipment.shipped', 'order.delivered']);

/**
 * Result of a website event against the current state.
 * `applied: false` means the event was recorded but the platform state did not change; `reason` says why.
 * @returns {{ applied: boolean, to: string, reason: string | null }}
 */
export function evaluateWebsiteEvent(currentState, trigger) {
  if (!WEBSITE_TRANSITION_TRIGGERS.includes(trigger)) return { applied: false, to: currentState, reason: 'no_state_change' };
  if (ORDER_TERMINAL_STATES.includes(currentState)) return { applied: false, to: currentState, reason: 'terminal_state' };
  const t = findTransition(currentState, 'website', trigger);
  if (t) return { applied: true, to: t.to, reason: null };
  const target = ORDER_TRANSITIONS.find((x) => x.actor === 'website' && x.trigger === trigger)?.to;
  return { applied: false, to: currentState, reason: target === currentState ? 'already_in_state' : 'transition_not_allowed' };
}
