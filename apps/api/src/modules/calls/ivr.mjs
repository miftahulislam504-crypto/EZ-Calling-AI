import { FIXED_IVR, KEYPAD } from '../../common/platform.mjs';

// The fixed order confirmation IVR (plan section 4.7; docs/phase-0/01 and 03). A pure function: given the IVR state and what the customer did, it says
// what to play next and what the customer decided. It knows nothing about providers, prompts' wording or the database, so it is easy to test.
//
// A plan item is one of: { say: slot } | { collect: slot } | { transfer: true } | { hangup: true }

/** @typedef {{ repeats: number }} IvrState */

export const initialIvrState = () => ({ repeats: 0 });

/** What to play when the customer answers: notice (tests only), introduction, order summary, menu. */
export function startPlan({ hasOrderNumber, playTestNotice }) {
  return {
    plan: [...(playTestNotice ? [{ say: 'test_notice' }] : []), { say: hasOrderNumber ? 'intro' : 'intro_plain' }, { say: 'order_summary' }, { collect: 'menu' }],
    state: initialIvrState(),
  };
}

const END = [{ say: 'goodbye' }, { hangup: true }];

/**
 * @param {{ state: IvrState, event: { type: 'dtmf.collected' | 'dtmf.timeout', digits?: string | null }, canTransfer: boolean }} input
 * @returns {{ plan: any[], state: IvrState, response: string | null, done: boolean, action: 'collect' | 'hangup' | 'transfer' }}
 */
export function nextPlan({ state, event, canTransfer }) {
  const digit = event.type === 'dtmf.collected' ? String(event.digits ?? '').trim().slice(0, 1) : null;
  const response = digit ? KEYPAD[digit] ?? 'invalid_input' : 'no_input';

  if (response === 'confirm') return { plan: [{ say: 'confirmed' }, ...END], state, response, done: true, action: 'hangup' };
  if (response === 'cancel_request') return { plan: [{ say: 'cancellation_received' }, ...END], state, response, done: true, action: 'hangup' };
  if (response === 'agent') {
    if (canTransfer) return { plan: [{ say: 'transfer' }, { transfer: true }], state, response, done: true, action: 'transfer' };
    // No customer care number or no transfer support: the fallback route runs at once (rule R-08).
    return { plan: [{ say: 'transfer_failed' }, ...END], state, response, done: true, action: 'hangup' };
  }
  // invalid key or no key: repeat the menu once, then end the call so the retry policy can run
  if (state.repeats < FIXED_IVR.maxMenuRepeats) {
    return { plan: [{ say: response === 'no_input' ? 'no_input' : 'invalid_input' }, { collect: 'menu' }], state: { repeats: state.repeats + 1 }, response: null, done: false, action: 'collect' };
  }
  return { plan: [{ say: response === 'no_input' ? 'no_input' : 'invalid_input' }, ...END], state, response, done: true, action: 'hangup' };
}

/** After a transfer failed: apologise, say goodbye and end. */
export const transferFailedPlan = () => [{ say: 'transfer_failed' }, ...END];
export const fallbackPlan = () => [{ say: 'fallback' }, { hangup: true }];
