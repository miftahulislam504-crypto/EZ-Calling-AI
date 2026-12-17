// Voice provider adapter contract (plan section 6.2). Every telephony provider is wrapped by one adapter so that the platform never
// depends on one vendor. An adapter is created per provider account and holds that account's credentials and webhook secrets.
//
//   createOutboundCall(input)  start a call; input.clientReference is the platform attempt id (used for idempotency and reconciliation)
//   endCall(providerCallId)    hang up
//   transferCall(input)        bridge the live call to another number (adapters that cannot do it declare supportsTransfer = false)
//   getCallStatus(ref)         ask the provider what it knows ({ providerCallId } or { clientReference }); used to reconcile
//   verifyWebhook(request)     true only for an authentic, fresh callback
//   normalizeWebhook(request)  provider payload to a NormalizedCallEvent
//   renderControl(list)        platform instructions to the response format this provider understands
//
// Failures are reported with ProviderError (the call was not created) or ProviderTimeoutError (unknown: the call may exist).

import { createCapabilityProfile } from './capabilities.mjs';

export const ADAPTER_METHODS = Object.freeze(['createOutboundCall', 'endCall', 'transferCall', 'getCallStatus', 'verifyWebhook', 'normalizeWebhook', 'renderControl']);

/** Platform-neutral events an adapter produces. */
export const NORMALIZED_EVENT_TYPES = Object.freeze([
  'call.ringing', 'call.answered', 'call.no_answer', 'call.busy', 'call.failed', 'call.rejected', 'call.invalid_number', 'call.ended',
  'dtmf.collected', 'dtmf.timeout', 'transfer.connected', 'transfer.failed',
  // Phase 6: what the customer said, as text, when the provider can listen and transcribe one turn at a time
  'speech.collected', 'speech.timeout',
]);

/** Platform-neutral call-control instructions returned to the provider after each event. */
export const INSTRUCTION_TYPES = Object.freeze(['say', 'play', 'collect_dtmf', 'transfer', 'hangup', 'listen']);

/**
 * How an adapter can hear the customer, beyond the keypad (Phase 6). It is an optional property of an adapter, not one of the seven capability keys of plan 6.2:
 *   'none'       the provider can only collect keypad digits
 *   'transcript' the provider listens for one turn and sends back text with a confidence (the `listen` instruction, `speech.collected`)
 *   'stream'     the provider carries the audio as a stream the platform transcribes itself (needs supportsMediaStreaming)
 * The AI voice agent needs 'transcript' or 'stream'.
 */
export const SPEECH_INPUT_MODES = Object.freeze(['none', 'transcript', 'stream']);
export const speechInputOf = (adapter) => (SPEECH_INPUT_MODES.includes(adapter?.speechInput) ? adapter.speechInput : 'none');

/**
 * Agent-side features of an adapter (Phase 8), also optional and outside the seven capability keys of plan 6.2:
 *   warmTransfer  the provider can tell the agent who is calling before the customer is bridged (a `transfer` instruction with `whisper`)
 *   softphone     the provider can issue a browser calling session for an agent (`createSoftphoneSession`)
 * An adapter that says nothing has neither, so "not tested" is never read as "supported".
 */
export const agentFeaturesOf = (adapter) => ({ warmTransfer: adapter?.agentFeatures?.warmTransfer === true, softphone: adapter?.agentFeatures?.softphone === true && typeof adapter?.createSoftphoneSession === 'function' });

export class ProviderError extends Error {
  /** @param {string} message @param {{ code?: string, retryable?: boolean, created?: boolean, cause?: unknown }} [o] */
  constructor(message, { code = 'provider_error', retryable = false, created = false, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'ProviderError';
    this.code = code;
    /** True when trying again later may succeed (outage, rate limit). */
    this.retryable = retryable;
    /** Always false for ProviderError: the provider reported that no call was created. */
    this.created = created;
  }
}

/** The request may or may not have created a call. The caller must reconcile before trying again (plan 6.3). */
export class ProviderTimeoutError extends Error {
  constructor(message = 'The provider did not answer in time', options) { super(message, options); this.name = 'ProviderTimeoutError'; this.code = 'timeout'; }
}

/** Check that an object honours the adapter contract. Throws with every problem at once. */
export function assertProviderAdapter(adapter) {
  const problems = [];
  if (!adapter || typeof adapter !== 'object') throw new TypeError('A provider adapter must be an object.');
  if (typeof adapter.key !== 'string' || !/^[a-z][a-z0-9-]{1,30}$/.test(adapter.key)) problems.push('key must be a short lowercase identifier');
  try { createCapabilityProfile(adapter.capabilities ?? {}); } catch (error) { problems.push(`capabilities: ${error.message}`); }
  for (const method of ADAPTER_METHODS) if (typeof adapter[method] !== 'function') problems.push(`missing method ${method}`);
  if (problems.length) throw new Error(`Invalid provider adapter: ${problems.join('; ')}`);
  return adapter;
}

/** Validate a normalized event; returns the list of problems. */
export function checkNormalizedEvent(event) {
  const problems = [];
  if (!event || typeof event !== 'object') return ['event must be an object'];
  if (!NORMALIZED_EVENT_TYPES.includes(event.type)) problems.push(`unknown event type ${event.type}`);
  if (typeof event.eventId !== 'string' || !event.eventId) problems.push('eventId is required (it is the duplicate key)');
  if (!event.providerCallId && !event.clientReference) problems.push('providerCallId or clientReference is required');
  if (Number.isNaN(Date.parse(event.occurredAt))) problems.push('occurredAt must be an ISO date');
  return problems;
}

/** Validate instructions produced by the platform before an adapter renders them. */
export function checkInstructions(list) {
  const problems = [];
  if (!Array.isArray(list) || list.length === 0) return ['instructions must be a non-empty list'];
  list.forEach((item, i) => {
    if (!INSTRUCTION_TYPES.includes(item?.type)) return problems.push(`instruction ${i}: unknown type ${item?.type}`);
    if (item.type === 'say' && !(typeof item.text === 'string' && item.text)) problems.push(`instruction ${i}: say needs text`);
    if (item.type === 'play' && !(typeof item.url === 'string' && item.url)) problems.push(`instruction ${i}: play needs url`);
    if (item.type === 'transfer' && !(typeof item.to === 'string' && item.to)) problems.push(`instruction ${i}: transfer needs a number`);
    if (item.type === 'collect_dtmf' && !(Number.isInteger(item.timeoutSeconds) && item.timeoutSeconds > 0)) problems.push(`instruction ${i}: collect_dtmf needs timeoutSeconds`);
    if (item.type === 'listen' && !(Number.isInteger(item.timeoutSeconds) && item.timeoutSeconds > 0 && Number.isInteger(item.maxSeconds) && item.maxSeconds >= item.timeoutSeconds)) problems.push(`instruction ${i}: listen needs timeoutSeconds and a maxSeconds that is not smaller`);
  });
  return problems;
}
