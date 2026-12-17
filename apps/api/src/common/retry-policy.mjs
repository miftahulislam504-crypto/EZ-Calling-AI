import { DECISIVE_RESPONSES } from './platform.mjs';

/**
 * What happens after one attempt ended (plan section 9, table "Retry by failure reason"; docs/phase-0/03 outcome handling).
 * `reason` is the provider outcome when the call was not answered, or the customer response when it was.
 *
 * @param {{ providerOutcome: string, customerResponse?: string | null, attemptNo: number, maxAttempts: number, gapMinutes: Record<string, number> }} input
 * @returns {{ action: string, gapMinutes?: number, finalOutcome?: string, reviewReason?: string, reason: string }}
 */
export function decideAfterAttempt({ providerOutcome, customerResponse = null, attemptNo, maxAttempts, gapMinutes }) {
  const gap = (key) => Math.max(Number(gapMinutes[key] ?? gapMinutes.no_answer ?? 30), 1);
  const retryOrEnd = (key, endOutcome) => (attemptNo < maxAttempts
    ? { action: 'retry', gapMinutes: gap(key), reason: key }
    : { action: 'exhausted', finalOutcome: endOutcome, reason: key });

  if (providerOutcome === 'invalid_number') return { action: 'stop', finalOutcome: 'stopped', reviewReason: 'invalid_number', reason: 'invalid_number' };
  if (providerOutcome === 'rejected') return { action: 'stop', finalOutcome: 'needs_review', reviewReason: 'rejected_by_provider_or_network', reason: 'rejected' };
  if (providerOutcome === 'no_answer') return retryOrEnd('no_answer', 'unreached');
  if (providerOutcome === 'busy') return retryOrEnd('busy', 'unreached');
  if (providerOutcome === 'failed' || providerOutcome === 'provider_error') return retryOrEnd('no_answer', 'unreached');
  if (providerOutcome === 'answered') {
    if (DECISIVE_RESPONSES.includes(customerResponse)) return { action: 'complete', reason: customerResponse };
    const key = ['invalid_input', 'no_input'].includes(customerResponse) ? customerResponse : 'hangup';
    return retryOrEnd(key, 'no_response');
  }
  return { action: 'stop', finalOutcome: 'needs_review', reviewReason: `unknown_outcome_${providerOutcome}`, reason: providerOutcome };
}
