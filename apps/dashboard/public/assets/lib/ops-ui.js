// Shared pieces of the Phase 4 pages: labels, badges and small formatters for agents, incidents and the failure queue.
import { h } from './h.js';
import { badge } from './ui.js';
import { titleCase } from './format.js';

export const AGENT_STATE_LABEL = { OFFLINE: 'Offline', AVAILABLE: 'Available', RINGING: 'Ringing', BUSY: 'On a call', WRAP_UP: 'Wrap-up' };
export const AGENT_STATE_KIND = { OFFLINE: 'plain', AVAILABLE: 'ok', RINGING: 'info', BUSY: 'accent', WRAP_UP: 'warn' };
export const agentStateBadge = (state) => badge(AGENT_STATE_LABEL[state] ?? titleCase(state.toLowerCase()), AGENT_STATE_KIND[state] ?? 'plain');

export const TRANSFER_STATUS_LABEL = { ringing: 'Ringing', connected: 'Connected', completed: 'Completed', no_answer: 'No answer', busy: 'Busy', failed: 'Failed', abandoned: 'Customer hung up' };
export const TRANSFER_STATUS_KIND = { ringing: 'info', connected: 'accent', completed: 'ok', no_answer: 'warn', busy: 'warn', failed: 'bad', abandoned: 'plain' };
export const transferBadge = (status) => badge(TRANSFER_STATUS_LABEL[status] ?? titleCase(status), TRANSFER_STATUS_KIND[status] ?? 'plain');
export const TARGET_LABEL = { agent: 'Agent', fallback_number: 'Fallback number', campaign_number: 'Customer care number' };

export const SEVERITY_KIND = { info: 'info', warning: 'warn', critical: 'bad' };
export const severityBadge = (severity) => badge(titleCase(severity), SEVERITY_KIND[severity] ?? 'plain');
export const INCIDENT_STATUS_KIND = { open: 'bad', acknowledged: 'warn', resolved: 'ok' };
export const incidentStatusBadge = (status) => badge(titleCase(status), INCIDENT_STATUS_KIND[status] ?? 'plain');

export const FAILURE_KIND_LABEL = { call_review: 'Needs review', held_call: 'Held for a long time', blocked_call: 'Blocked', callback_overdue: 'Callback overdue', dead_letter: 'Dead letter' };
export const FAILURE_KIND_BADGE = { call_review: 'bad', held_call: 'warn', blocked_call: 'plain', callback_overdue: 'warn', dead_letter: 'bad' };

export const PROVIDER_HEALTH_LABEL = { healthy: 'Healthy', degraded: 'Degraded', circuit_open: 'Paused after failures', paused: 'Route disabled' };
export const PROVIDER_HEALTH_KIND = { healthy: 'ok', degraded: 'warn', circuit_open: 'bad', paused: 'plain' };

export const WEEKDAYS = [['0', 'Sun'], ['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat']];

/** "3 min 12 s" style clock for a running call. */
export const clock = (totalSeconds) => { const s = Math.max(Math.round(totalSeconds ?? 0), 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** A small label above a figure, used in the strips at the top of the monitor. */
export const stat = (label, value, note, tone) => h('div', { class: `tile${tone ? ` tile-${tone}` : ''}` }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
