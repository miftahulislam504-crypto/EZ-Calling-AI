import { h, icon, badge, banner, pageHead, skeleton, emptyState, errorState, button, busy, selectField, openModal, confirmDialog, toast, tabs, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';
import { envBadge, kvList, loadMoreRow } from '../lib/integration-ui.js';
import { CALL_STATUS_KIND, OUTCOME_LABEL, PROVIDER_OUTCOME_LABEL, RESPONSE_LABEL, TRIGGER_TEXT, callStatusBadge, money, outcomeBadge, reasonText, seconds } from '../lib/voice-ui.js';

const STATUSES = ['SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING', 'ANSWERED', 'IN_PROGRESS', 'TRANSFER_PENDING', 'COMPLETED', 'TRANSFERRED', 'NO_ANSWER', 'BUSY', 'FAILED', 'CANCELLED'];

export async function callsPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const canManage = ctx.can('calls.manage');
  const state = { env: '', tab: ['calls', 'attention', 'callbacks'].includes(initialTab) ? initialTab : 'calls' };
  const body = h('div');
  const tabHolder = h('div');
  const items = [{ id: 'calls', label: 'All calls' }, { id: 'attention', label: 'Needs attention' }, { id: 'callbacks', label: 'Callback requests' }];
  const drawTabs = () => mount(tabHolder, tabs(items, state.tab, (id) => { state.tab = id; show(); }));
  const envFilter = selectField({ label: 'Environment', name: 'env', small: true, value: '', options: [{ value: '', label: 'All environments' }, { value: 'test', label: 'Test' }, { value: 'live', label: 'Live' }], onChange: (v) => { state.env = v; show(); } }).el;
  drawTabs();
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Calls', description: 'Every confirmation call: when it is due, what happened on each attempt, and what the customer decided.', actions: envFilter }), tabHolder, body));
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
  const renderers = { calls: callsTab, attention: attentionTab, callbacks: callbacksTab };
  async function show() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try { await renderers[state.tab](body); } catch (e) { mount(body, errorState(e, show)); }
  }

  // ---------------------------------------------------------------- list
  const statusLine = (c) => {
    if (c.status === 'SCHEDULED') {
      const due = c.attemptCount === 0 ? 'First attempt' : `Attempt ${c.attemptCount + 1}`;
      return h('div', { class: 'faint' }, c.holdReason ? reasonText(c.holdReason) : `${due} ${c.nextAttemptAt ? `due ${formatDateTime(c.nextAttemptAt, tz)}` : ''}`);
    }
    if (c.holdReason && ['CANCELLED', 'FAILED'].includes(c.status)) return h('div', { class: 'faint' }, reasonText(c.holdReason));
    if (c.reviewReason) return h('div', { class: 'faint' }, reasonText(c.reviewReason));
    return null;
  };

  function callRows(rows, onChange) {
    if (rows.length === 0) return null;
    const head = h('thead', null, h('tr', null, h('th', null, 'Call'), h('th', null, 'Status'), h('th', null, 'Outcome'), h('th', null, 'Attempts'), h('th', null, 'Updated'), h('th', null, h('span', { class: 'sr-only' }, 'Actions'))));
    const row = (c) => h('tr', null,
      h('td', null, h('div', null, h('strong', null, c.purpose === 'test_call' ? 'Test call' : c.externalOrderId ?? 'Order'), ' ', envBadge(c.environment)), h('div', { class: 'faint' }, c.phone ?? 'No valid number')),
      h('td', null, callStatusBadge(c.status), statusLine(c)),
      h('td', null, outcomeBadge(c.finalOutcome) ?? h('span', { class: 'faint' }, '-'), c.customerResponse && h('div', { class: 'faint' }, RESPONSE_LABEL[c.customerResponse])),
      h('td', { class: 'num' }, `${c.attemptCount} of ${c.maxAttempts}`),
      h('td', { class: 'muted' }, h('div', null, formatDateTime(c.updatedAt, tz)), h('div', { class: 'faint' }, timeAgo(c.updatedAt))),
      h('td', { class: 'cell-actions' }, button({ label: 'Details', size: 'sm', onClick: () => details(c, onChange) })));
    return h('div', { class: 'table-wrap' }, h('table', { class: 'table', 'data-testid': 'calls-table' }, head, h('tbody', null, ...rows.map(row))));
  }

  async function callsTab(box) {
    const filters = { status: '', outcome: '', search: '' };
    let rows = []; let cursor = null;
    const table = h('div');
    const query = () => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v); if (state.env) p.set('environment', state.env); if (cursor) p.set('cursor', cursor); p.set('limit', '25'); return `?${p}`; };
    async function load(reset) {
      if (reset) { rows = []; cursor = null; }
      const r = await api.get(`${base}/calls${query()}`);
      rows = rows.concat(r.items); cursor = r.nextCursor; draw();
    }
    function draw() {
      const filtered = filters.status || filters.outcome || filters.search || state.env;
      const content = callRows(rows, () => load(true).catch(fail('Could not refresh')));
      mount(table, content ?? emptyState({ iconName: 'phone', title: 'No calls', text: filtered ? 'No call matches these filters.' : 'When an order arrives and the confirmation campaign is active, its call appears here.' }), cursor && loadMoreRow(() => load(false).catch(fail('Could not load more'))));
    }
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search by order number', 'aria-label': 'Search by order number', onInput: debounce((e) => { filters.search = e.target.value.trim(); load(true).catch(fail('Search failed')); }) });
    const status = selectField({ label: 'Status', name: 'status', small: true, value: '', options: [{ value: '', label: 'Any status' }, ...STATUSES.map((s) => ({ value: s, label: s.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) }))], onChange: (v) => { filters.status = v; load(true).catch(fail('Filter failed')); } }).el;
    const outcome = selectField({ label: 'Outcome', name: 'outcome', small: true, value: '', options: [{ value: '', label: 'Any outcome' }, ...Object.entries(OUTCOME_LABEL).map(([value, label]) => ({ value, label }))], onChange: (v) => { filters.outcome = v; load(true).catch(fail('Filter failed')); } }).el;
    mount(box, h('div', { class: 'card' }, h('div', { class: 'toolbar' }, h('div', { class: 'search' }, icon('search', { size: 16 }), search), status, outcome, h('span', { class: 'spacer' }), button({ label: 'Refresh', iconName: 'arrow', onClick: () => load(true).catch(fail('Could not refresh')) })), table));
    await load(true);
  }

  async function attentionTab(box) {
    const q = new URLSearchParams({ needsReview: 'true', limit: '50' }); if (state.env) q.set('environment', state.env);
    const r = await api.get(`${base}/calls?${q}`);
    const content = callRows(r.items, () => show());
    mount(box, h('div', { class: 'stack' },
      banner('info', 'These calls could not be finished by the platform and need a person: a number that cannot be called, a refusal from the provider, or a prompt that could not be played. You can also replay them from Orders and events, Needs attention.'),
      h('div', { class: 'card' }, content ?? emptyState({ iconName: 'check', title: 'Nothing needs attention', text: 'Every call is either finished or on its way.' }))));
  }

  async function callbacksTab(box) {
    const r = await api.get(`${base}/callbacks`);
    const open = r.items.filter((c) => c.status === 'open'); const done = r.items.filter((c) => c.status !== 'open');
    const row = (c) => h('tr', null,
      h('td', null, h('strong', null, c.externalOrderId ?? 'Order'), ' ', envBadge(c.environment), c.customerName && h('div', { class: 'faint' }, c.customerName)),
      h('td', null, 'Nobody could take the transfer'), h('td', { class: 'muted' }, formatDateTime(c.dueAt, tz)),
      h('td', null, c.status === 'open' ? badge('Open', 'warn') : badge('Done', 'ok')),
      h('td', { class: 'cell-actions' }, c.status === 'open' && canManage && button({ label: 'Mark done', size: 'sm', onClick: async (ev) => { await busy(ev.currentTarget, () => api.post(`${base}/callbacks/${c.id}/complete`, {})).then(() => { toast({ title: 'Callback marked as done' }); show(); }).catch(fail('Could not update')); } })));
    const table = (list) => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Order'), h('th', null, 'Why'), h('th', null, 'Call back by'), h('th', null, 'Status'), h('th', null, h('span', { class: 'sr-only' }, 'Actions')))), h('tbody', null, ...list.map(row))));
    mount(box, h('div', { class: 'card' }, r.items.length ? table([...open, ...done]) : emptyState({ iconName: 'headset', title: 'No callback requests', text: 'When a customer presses 2 and nobody can take the transfer, a callback request is created here.' })));
  }

  // ---------------------------------------------------------------- detail
  async function details(c, onChange) {
    const d = await api.get(`${base}/calls/${c.id}`).catch((e) => { fail('Could not open the call')(e); return null; });
    if (!d) return;
    const { call, attempts, events, pinned } = d;
    const waiting = call.status === 'SCHEDULED'; const early = ['SCHEDULED', 'QUEUED', 'SUBMITTING', 'RINGING'].includes(call.status);
    const attemptTable = attempts.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
      h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Network'), h('th', null, 'Customer'), h('th', null, 'Length'), h('th', null, 'Cost'))),
      h('tbody', null, ...attempts.map((a) => h('tr', null, h('td', { class: 'num' }, a.attemptNo), h('td', null, a.providerOutcome ? PROVIDER_OUTCOME_LABEL[a.providerOutcome] ?? a.providerOutcome : a.submitState === 'rejected' ? 'Not placed' : 'In progress', a.error && h('div', { class: 'faint' }, a.error)),
        h('td', null, a.customerResponse ? RESPONSE_LABEL[a.customerResponse] : '-', a.transferResult && h('div', { class: 'faint' }, `Transfer: ${a.transferResult}`)), h('td', { class: 'num' }, seconds(a.durationSeconds)), h('td', { class: 'num' }, a.costMinor === null ? '-' : money(a.costMinor))))))) : h('p', { class: 'muted' }, 'No attempt has been made yet.');
    const timeline = h('ul', { class: 'timeline', 'data-testid': 'call-timeline' }, ...events.filter((e) => e.type !== 'check' || e.detail?.result !== 'passed').map((e) => {
      const title = e.type === 'check' ? `Held: ${reasonText(e.detail?.reason)}` : e.type === 'note' ? 'Note' : TRIGGER_TEXT[e.trigger] ?? e.trigger;
      const kind = !e.applied ? 't-warn' : ['FAILED'].includes(e.to) ? 't-bad' : '';
      const sub = !e.applied ? 'Recorded but ignored. It arrived late, twice or out of order.' : e.to && e.from !== e.to ? `${pretty(e.from ?? 'Start')} to ${pretty(e.to)}` : e.detail?.digits ? `Key pressed: ${e.detail.digits}` : null;
      return h('li', { class: kind }, h('div', { class: 't-title' }, title), sub && h('div', { class: 't-sub' }, sub), h('div', { class: 't-sub' }, formatDateTime(e.occurredAt, tz)));
    }));
    const pin = pinned ? kvList([['Flow', `${pinned.flow.id} v${pinned.flow.version}`], ['Pinned at', formatDateTime(pinned.pinnedAt, tz)], ['Order', pinned.order ? `${pinned.order.externalId}, ${pinned.order.items} item${pinned.order.items === 1 ? '' : 's'}, ${money(pinned.order.totalMinor, pinned.order.currency)}` : '-'],
      ['Prompt versions', Object.entries(pinned.prompts).map(([k, p]) => `${k.replace(/_/g, ' ')} v${p.version}${p.mode === 'audio' ? ' (recording)' : ''}`).join(', ')], ['Customer care number', pinned.hasTransferNumber ? 'Set' : 'Not set']]) : h('p', { class: 'muted' }, 'The prompts are pinned when the call is first placed.');
    const content = h('div', { class: 'stack' },
      kvList([['Status', callStatusBadge(call.status)], ['Outcome', outcomeBadge(call.finalOutcome)], ['Order', call.externalOrderId], ['Number', call.phone], ['Environment', envBadge(call.environment)], ['Scheduled for', formatDateTime(call.scheduledFor, tz)],
        ['Waiting reason', call.holdReason && reasonText(call.holdReason)], ['Needs review', call.reviewReason && reasonText(call.reviewReason)]]),
      h('h4', null, 'Attempts'), attemptTable, h('h4', null, 'Pinned for this call'), pin, h('h4', null, 'History'), timeline);
    const actions = [];
    if (canManage && waiting) actions.push(button({ label: 'Call now', iconName: 'phone', onClick: async (ev) => { await busy(ev.currentTarget, () => api.post(`${base}/calls/${call.id}/start-now`, {})).then(() => { dialog.close(); toast({ title: 'The call will start as soon as the checks allow' }); onChange(); }).catch(fail('Could not start the call')); } }));
    if (canManage && early) actions.push(button({ label: 'Cancel call', kind: 'danger', onClick: async () => { if (!(await confirmDialog({ title: 'Cancel this call?', message: 'The customer will not be called for this attempt. The order stays as it is.', confirmLabel: 'Cancel call', danger: true }))) return; await api.post(`${base}/calls/${call.id}/cancel`, {}).then(() => { dialog.close(); toast({ title: 'Call cancelled' }); onChange(); }).catch(fail('Could not cancel')); } }));
    actions.push(button({ label: 'Close', onClick: () => dialog.close() }));
    const dialog = openModal({ title: call.purpose === 'test_call' ? 'Test call' : `Call for ${call.externalOrderId ?? 'order'}`, description: `Call ${call.id.slice(0, 8)}`, content, actions, wide: true });
  }

  await show();
}

const pretty = (state) => titleCase(String(state).toLowerCase());
function debounce(fn, ms = 300) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
void CALL_STATUS_KIND;
