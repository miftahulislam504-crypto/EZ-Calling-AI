import { h } from './h.js';
import { badge } from './ui.js';
import { titleCase } from './format.js';

// Shared pieces for the voice pages: calls, campaigns, Voice Studio, customers, reports.

export const CALL_STATUS_KIND = {
  SCHEDULED: 'plain', QUEUED: 'info', SUBMITTING: 'info', RINGING: 'info', ANSWERED: 'info', IN_PROGRESS: 'info', TRANSFER_PENDING: 'info',
  COMPLETED: 'ok', TRANSFERRED: 'ok', NO_ANSWER: 'warn', BUSY: 'warn', FAILED: 'bad', CANCELLED: 'plain',
};
export const OUTCOME_LABEL = {
  confirmed: 'Confirmed', agent_transferred: 'Transferred to customer care', agent_callback: 'Callback requested', cancellation_requested: 'Cancellation requested', unreached: 'Not reached',
  no_response: 'Answered, no decision', stopped: 'Stopped', blocked: 'Blocked', cancelled: 'Cancelled', needs_review: 'Needs review', fallback_played: 'Fallback message played',
};
export const OUTCOME_KIND = { confirmed: 'ok', agent_transferred: 'ok', agent_callback: 'warn', cancellation_requested: 'warn', unreached: 'warn', no_response: 'warn', stopped: 'bad', blocked: 'plain', cancelled: 'plain', needs_review: 'bad', fallback_played: 'bad' };
export const RESPONSE_LABEL = { confirm: 'Pressed 1 (confirm)', agent: 'Pressed 2 (customer care)', cancel_request: 'Pressed 3 (cancel)', invalid_input: 'Invalid key', no_input: 'No key pressed', hangup: 'Hung up' };
export const PROVIDER_OUTCOME_LABEL = { answered: 'Answered', no_answer: 'No answer', busy: 'Busy', failed: 'Network failure', rejected: 'Rejected', invalid_number: 'Invalid number', cancelled: 'Cancelled' };

/** Why a call is waiting, was blocked, or needs a person. Plain words for the reasons the platform records. */
export const REASON_TEXT = {
  quiet_hours: 'Waiting for quiet hours to end', holiday: 'Waiting: holiday', outside_working_hours: 'Waiting for working hours', customer_window: 'Waiting for the time the customer prefers',
  minimum_gap: 'Waiting for the minimum gap between calls', daily_contact_cap: 'Daily contact limit reached', weekly_contact_cap: 'Weekly contact limit reached', daily_budget_reached: 'Daily call budget reached',
  concurrency_limit: 'Too many calls at once', business_paused: 'Calls are paused for this workspace', campaign_paused: 'The campaign is not active', emergency_stop: 'Platform emergency stop is on',
  no_provider: 'No voice provider is available', provider_unavailable: 'The voice provider is unavailable', capacity: 'Provider is at capacity',
  no_consent: 'No consent on record', suppressed: 'Number is on the opt-out list', invalid_number: 'The phone number is not valid',
  rejected_by_provider_or_network: 'The network refused the call', provider_rejected_call: 'The provider refused the call', unknown_provider_state: 'The provider state could not be confirmed', audio_unavailable: 'A prompt could not be played',
  cancelled_by_user: 'Cancelled by a person', claim_expired: 'A worker stopped, the call was freed',
};
export const reasonText = (reason) => REASON_TEXT[reason] ?? (reason?.startsWith('order_') ? `The order is now ${titleCase(reason.slice(6))}` : titleCase(String(reason ?? '')));

export const TRIGGER_TEXT = {
  created: 'Call scheduled', claimed: 'A worker took the call', submitting: 'Placing the call', provider_accepted: 'The provider accepted the call', call_ringing: 'Ringing', call_answered: 'Answered',
  ivr_started: 'Menu started', response_recorded: 'Customer decided', transfer_requested: 'Customer asked for customer care', transfer_connected: 'Transfer connected', transfer_failed_fallback: 'Nobody took the transfer',
  no_answer: 'No answer', busy: 'Line busy', provider_failed: 'The call failed', provider_rejected: 'The provider refused the call', provider_unavailable: 'Provider unavailable, will try again', retry_scheduled: 'Retry scheduled',
  retries_exhausted: 'No attempts left', cancelled: 'Cancelled', stopped: 'Stopped', deferred: 'Put back in the queue', audio_unavailable: 'A prompt could not be played',
  'call.ringing': 'Provider: ringing', 'call.answered': 'Provider: answered', 'call.ended': 'Provider: call ended', 'call.no_answer': 'Provider: no answer', 'call.busy': 'Provider: busy', 'call.failed': 'Provider: failed',
  'dtmf.collected': 'Provider: key pressed', 'dtmf.timeout': 'Provider: no key pressed', 'transfer.connected': 'Provider: transfer connected', 'transfer.failed': 'Provider: transfer failed',
};

export const callStatusBadge = (status) => badge(titleCase(status.toLowerCase()), CALL_STATUS_KIND[status] ?? 'plain');
export const outcomeBadge = (outcome) => (outcome ? badge(OUTCOME_LABEL[outcome] ?? titleCase(outcome), OUTCOME_KIND[outcome] ?? 'plain') : null);

export const money = (minor, currency = 'BDT') => `${currency} ${(Number(minor ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const percent = (share) => (share === null || share === undefined ? '-' : `${Math.round(share * 1000) / 10}%`);
export const seconds = (s) => (s === null || s === undefined ? '-' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);

/** Bangla text in its own element so the browser shapes it with a Bengali font. */
export const bangla = (text, extra = {}) => h('span', { lang: 'bn', class: 'bn', ...extra }, text);

/** Simple bars for a daily series: [{ label, value }] */
export function dayBars(rows, { height = 110, unit = '' } = {}) {
  const width = 560; const gap = 6; const max = Math.max(...rows.map((r) => r.value), 1);
  const bw = (width - gap * (rows.length - 1)) / rows.length;
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, text) => { const n = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (text !== undefined) n.textContent = text; return n; };
  const root = el('svg', { viewBox: `0 0 ${width} ${height + 22}`, class: 'chart', role: 'img', 'aria-label': 'Daily values' });
  rows.forEach((r, i) => {
    const bh = Math.max((r.value / max) * (height - 8), r.value > 0 ? 3 : 0);
    const x = i * (bw + gap);
    const bar = el('rect', { x, y: height - bh, width: bw, height: bh, rx: 3, class: 'bar' }); bar.append(el('title', {}, `${r.label}: ${r.value}${unit}`));
    root.append(bar);
    if (rows.length <= 14 || i % 2 === 0) root.append(el('text', { x: x + bw / 2, y: height + 16, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', opacity: 0.6 }, r.label));
  });
  root.append(el('line', { x1: 0, x2: width, y1: height, y2: height, class: 'chart-base' }));
  return root;
}

/** A progress bar. The width is set through the style object, which the strict content security policy allows (a style attribute it does not). */
export function meter(share, tone = 'accent', label) {
  const span = h('span');
  span.style.width = `${Math.round(Math.min(Math.max(share ?? 0, 0), 1) * 100)}%`;
  span.style.background = `var(--${tone})`;
  return h('div', label ? { class: 'meter', role: 'img', 'aria-label': label } : { class: 'meter', 'aria-hidden': 'true' }, span);
}
