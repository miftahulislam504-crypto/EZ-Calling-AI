import { h } from './h.js';
import { badge } from './ui.js';
import { titleCase } from './format.js';

// Shared pieces for the AI assistant tabs of Voice Studio (plan section 5).

/** The environment the AI tabs are showing. Kept while moving between tabs. */
export const aiView = { env: 'test' };

export const RESULT_KIND = { completed: 'ok', handoff: 'info', no_response: 'warn', unavailable: 'warn', abandoned: 'bad', active: 'info' };
export const RESULT_LABEL = { completed: 'Completed', handoff: 'Handed to a person', no_response: 'No response', unavailable: 'Not available', abandoned: 'Customer hung up', active: 'In progress' };
export const REASON_LABEL = {
  customer_request: 'The customer asked for a person', low_confidence: 'Not sure enough', unknown_question: 'No approved answer', complaint: 'Complaint', identity_failed: 'Identity not confirmed', repeated_misunderstanding: 'Could not understand',
  consequential_request: 'A change that needs a person', limit_reached: 'Turn, time or cost limit reached', safety: 'Attempts to steer the assistant', ai_unavailable: 'A tool did not work', ai_disabled: 'The assistant was switched off',
  provider_cannot_listen: 'The provider cannot listen', provider_cannot_speak: 'The provider cannot speak', concurrency_cap: 'Too many conversations at once', daily_budget: 'Daily AI budget reached', ai_error: 'The language model failed', silence: 'The customer said nothing',
  already_used: 'Already used on this call', opt_out: 'The customer asked not to be called again', customer_finished: 'The customer was finished', call_ended: 'The call ended', stale: 'Closed after being left open',
};
export const reasonText = (code) => (code ? (REASON_LABEL[code] ?? titleCase(code)) : '');
export const resultBadge = (result) => badge(RESULT_LABEL[result ?? 'active'] ?? titleCase(String(result)), RESULT_KIND[result ?? 'active'] ?? 'plain');

export const pct = (v) => (v === null || v === undefined ? 'n/a' : `${Math.round(v * 1000) / 10}%`);
export const taka = (minor) => (minor === null || minor === undefined ? 'n/a' : `BDT ${(minor / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const secondsText = (s) => (s === null || s === undefined ? 'n/a' : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`);

export const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));

export function envPicker(selectField, onChange) {
  return selectField({ label: 'Environment', name: 'ai-env', small: true, value: aiView.env, options: [{ value: 'test', label: 'Test (sandbox)' }, { value: 'live', label: 'Live (real customers)' }], onChange: (v) => { aiView.env = v; onChange(v); } });
}

/** The release gate as a table: what was measured, what is required, whether it passed. */
export function gateTable(gate, labels) {
  const fmt = (c) => (/rate|accuracy|correctness|recall|share/.test(c.key) && c.value !== null && c.value <= 1 ? pct(c.value) : c.value === null ? 'n/a' : String(c.value));
  const need = (c) => (/rate|accuracy|correctness|recall|share/.test(c.key) && c.required <= 1 ? pct(c.required) : String(c.required));
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', null, h('tr', null, h('th', null, 'Check'), h('th', { class: 'num' }, 'Measured'), h('th', { class: 'num' }, 'Required'), h('th', null, 'Result'))),
    h('tbody', null, ...gate.checks.map((c) => h('tr', null, h('td', null, c.label ?? labels?.[c.key] ?? c.key), h('td', { class: 'num' }, fmt(c)), h('td', { class: 'num' }, `${c.direction === 'at_most' ? 'at most ' : 'at least '}${need(c)}`), h('td', null, badge(c.ok ? 'Pass' : 'Fail', c.ok ? 'ok' : 'bad')))))));
}

export function checkbox({ label, name, checked = false, disabled = false }) {
  const input = h('input', { type: 'checkbox', name, checked: checked || undefined, disabled: disabled || undefined });
  return { el: h('label', { class: 'check-item' }, input, h('span', null, label)), input };
}
