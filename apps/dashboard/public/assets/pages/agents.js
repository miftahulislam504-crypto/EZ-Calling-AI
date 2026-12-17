import { h, mount, banner, badge, button, busy, confirmDialog, emptyState, errorState, field, openModal, pageHead, selectField, skeleton, tabs, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { checkbox } from '../lib/integration-ui.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { money, seconds } from '../lib/voice-ui.js';
import { AGENT_STATE_LABEL, TARGET_LABEL, WEEKDAYS, agentStateBadge, transferBadge } from '../lib/ops-ui.js';
import { agentWorkbench, contactCenterRenderers, contactCenterTabs } from './contact-center.js';

/**
 * Agents: the customer care team. Managers (agents.read) see the team, the transfer routing and the transfer log; a person with an agent profile
 * (agents.work) also has their own console: availability, the calls transferred to them and the callbacks to make.
 */
export async function agentsPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const manager = ctx.can('agents.read');
  const canManage = ctx.can('agents.manage');
  const worker = ctx.can('agents.work');
  if (!manager && !worker) { mount(el, h('div', { class: 'card' }, emptyState({ iconName: 'lock', title: 'Access restricted', text: 'Your role does not include this area.' }))); return; }
  const center = contactCenterTabs(ctx); // Phase 8: the advanced contact center
  const ids = [manager && 'team', manager && 'routing', manager && 'log', ...center.map((c) => c.id), worker && 'console'].filter(Boolean);
  const state = { tab: ids.includes(initialTab) ? initialTab : ids[0] };
  const body = h('div');
  const tabHolder = h('div');
  const items = [manager && { id: 'team', label: 'Team' }, manager && { id: 'routing', label: 'Transfer routing' }, manager && { id: 'log', label: 'Transfer log' }, ...center, worker && { id: 'console', label: 'My console' }].filter(Boolean);
  mount(tabHolder, tabs(items, state.tab, (id) => { state.tab = id; show(); }));
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Agents', description: 'Your customer care team. When a customer presses 2, the call goes to an available agent; if nobody answers, the next agent, the fallback number and then a callback are tried.' }), tabHolder, body));
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
  const renderers = { team: teamTab, routing: routingTab, log: logTab, console: consoleTab, ...contactCenterRenderers(ctx, { base, tz, show: () => show() }) };
  async function show() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try { await renderers[state.tab](body); } catch (e) { mount(body, errorState(e, show)); }
  }

  // ------------------------------------------------------------------ team
  async function teamTab(root) {
    const [list, members] = await Promise.all([api.get(`${base}/agents?includeArchived=true`), ctx.can('members.read') ? api.get(`${base}/members`).catch(() => ({ items: [] })) : Promise.resolve({ items: [] })]);
    const live = list.items.filter((a) => a.status === 'active'); const archived = list.items.filter((a) => a.status === 'archived');
    const c = list.counts;
    const tile = (label, value, note) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
    const scheduleText = (a) => (a.schedule.enabled ? `${a.schedule.days.map((d) => WEEKDAYS[d][1]).join(', ')} ${a.schedule.start} to ${a.schedule.end}` : 'Any time');
    const row = (a) => h('tr', null,
      h('td', null, h('div', { class: 'person' }, h('div', null, h('div', { class: 'name' }, a.name), h('div', { class: 'sub' }, a.linkedUser ? `Signs in as ${a.linkedUser.email}` : 'No sign-in linked')))),
      h('td', { class: 'num' }, a.phone),
      h('td', null, h('div', { class: 'row-wrap' }, agentStateBadge(a.state), a.status === 'active' && a.state !== 'OFFLINE' && !a.onSchedule && badge('Off schedule', 'warn'), !a.acceptsTransfers && badge('No transfers', 'plain')), h('div', { class: 'faint' }, `Since ${timeAgo(a.stateSince)}`)),
      h('td', { class: 'faint' }, scheduleText(a)),
      h('td', { class: 'num' }, `${a.today.offered} offered, ${a.today.connected} taken, ${a.today.missed} missed`),
      canManage && h('td', { class: 'cell-actions' }, rowActions(a)));
    function rowActions(a) {
      const out = [];
      if (a.status === 'archived') return button({ label: 'Restore', size: 'sm', onClick: (e) => busy(e.currentTarget, () => api.post(`${base}/agents/${a.id}/restore`).then(() => { toast({ title: 'Agent restored', kind: 'ok' }); return show(); }).catch(fail('Could not restore'))) });
      if (a.state === 'OFFLINE') out.push(button({ label: 'Set available', size: 'sm', onClick: (e) => busy(e.currentTarget, () => api.post(`${base}/agents/${a.id}/presence`, { action: 'online' }).then(show).catch(fail('Could not change availability'))) }));
      if (['AVAILABLE', 'WRAP_UP'].includes(a.state)) out.push(button({ label: 'Set offline', size: 'sm', onClick: (e) => busy(e.currentTarget, () => api.post(`${base}/agents/${a.id}/presence`, { action: 'offline' }).then(show).catch(fail('Could not change availability'))) }));
      if (['RINGING', 'BUSY', 'WRAP_UP'].includes(a.state)) out.push(button({ label: 'Reset', size: 'sm', onClick: async () => { if (await confirmDialog({ title: `Reset ${a.name}?`, message: 'Use this only when the status is stuck, for example the call already ended. The open transfer is closed and the agent becomes available.', confirmLabel: 'Reset agent' })) api.post(`${base}/agents/${a.id}/presence`, { action: 'reset' }).then(() => { toast({ title: 'Agent reset', kind: 'ok' }); return show(); }).catch(fail('Could not reset')); } }));
      out.push(button({ label: 'Edit', size: 'sm', onClick: () => editor(a) }));
      return h('div', { class: 'row-wrap' }, ...out);
    }
    function editor(existing) {
      const f = { name: field({ label: 'Name', name: 'name', value: existing?.name ?? '', maxlength: 80 }), phone: field({ label: 'Phone number', name: 'phone', value: existing?.phone ?? '', inputmode: 'tel', placeholder: '01XXXXXXXXX', hint: 'The number that rings when a customer is transferred.' }) };
      const link = selectField({ label: 'Sign-in account (optional)', name: 'userId', value: existing?.userId ?? '', hint: 'Link a team member so this agent can set their own availability and see their transferred calls.', options: [{ value: '', label: 'Not linked' }, ...members.items.filter((m) => m.status === 'active').map((m) => ({ value: m.userId, label: `${m.name} (${titleRole(m.role)})` }))] });
      const accepts = checkbox({ label: 'Takes transfers', name: 'accepts', checked: existing?.acceptsTransfers ?? true, hint: 'Turn off to keep the profile without sending calls to this agent.' });
      const sch = existing?.schedule ?? { enabled: false, days: [1, 2, 3, 4, 5, 6, 0], start: '09:00', end: '21:00' };
      const useSchedule = checkbox({ label: 'Limit to working hours', name: 'sched', checked: sch.enabled, hint: `Outside these hours the agent is skipped, in the business time zone (${tz}).` });
      const days = WEEKDAYS.map(([v, label]) => ({ v, label, box: checkbox({ label, name: `d${v}`, checked: sch.days.includes(Number(v)) }) }));
      const start = field({ label: 'Starts', name: 'start', type: 'time', value: sch.start }); const end = field({ label: 'Ends', name: 'end', type: 'time', value: sch.end });
      const errorBox = h('div', { class: 'error', role: 'alert' });
      const form = h('form', { class: 'stack', novalidate: true }, f.name.el, f.phone.el, link.el, accepts.el, useSchedule.el, h('div', { class: 'check-grid' }, ...days.map((d) => d.box.el)), h('div', { class: 'form-grid' }, start.el, end.el), errorBox);
      const submit = button({ label: existing ? 'Save changes' : 'Add agent', kind: 'primary', onClick: () => form.requestSubmit() });
      const dialog = openModal({ title: existing ? `Edit ${existing.name}` : 'Add an agent', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = { name: f.name.input.value, phone: f.phone.input.value, acceptsTransfers: accepts.input.checked, schedule: { enabled: useSchedule.input.checked, days: days.filter((d) => d.box.input.checked).map((d) => Number(d.v)), start: start.input.value, end: end.input.value } };
        if (existing) payload.userId = link.select.value; else if (link.select.value) payload.userId = link.select.value;
        try { await busy(submit, () => (existing ? api.patch(`${base}/agents/${existing.id}`, payload) : api.post(`${base}/agents`, payload))); dialog.close(); toast({ title: existing ? 'Agent updated' : 'Agent added', kind: 'ok' }); show(); } catch (err) { errorBox.textContent = err.message; }
      });
    }
    const titleRole = (r) => r.replace(/_/g, ' ');
    mount(root, h('div', { class: 'stack' },
      h('div', { class: 'grid grid-4' }, tile('Available now', c.eligibleNow, `${c.available} available in total`), tile('On a call', c.busy + c.ringing, `${c.ringing} ringing`), tile('Wrap-up', c.wrapUp), tile('Offline', c.offline)),
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', null, 'Team'), canManage && button({ label: 'Add agent', iconName: 'plus', kind: 'primary', onClick: () => editor(null) })),
        live.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Agent'), h('th', null, 'Phone'), h('th', null, 'Status'), h('th', null, 'Working hours'), h('th', null, 'Today'), canManage && h('th', null, ''))), h('tbody', null, ...live.map(row))))
          : emptyState({ iconName: 'headset', title: 'No agents yet', text: 'Without agents, a transfer goes straight to the customer care number set on the campaign. Add agents to share the calls and see who is available.', action: canManage ? button({ label: 'Add the first agent', kind: 'primary', onClick: () => editor(null) }) : undefined })),
      archived.length > 0 && h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Archived'), h('span', { class: 'faint' }, 'Kept for history. They receive no calls.')), h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('tbody', null, ...archived.map(row))))),
      banner('info', 'An agent becomes available when they or a supervisor set them available. The agent state is separate from the phone: the platform learns that a call ended from the provider, so a call that is still open keeps the agent on a call until the provider reports it.')));
  }

  // ------------------------------------------------------------------ routing
  async function routingTab(root) {
    const { policy } = await api.get(`${base}/routing-policy`);
    const strategy = selectField({ label: 'How to choose between available agents', name: 'strategy', value: policy.strategy, options: [{ value: 'round_robin', label: 'Round robin: the agent who has waited longest' }, { value: 'least_busy', label: 'Least busy: the fewest transfers today' }] });
    const ring = field({ label: 'Ring time per target (seconds)', name: 'ring', type: 'number', value: policy.ringTimeoutSeconds, hint: 'How long a phone rings before the next target is tried. 10 to 60.' });
    const max = field({ label: 'Agents to try per call', name: 'max', type: 'number', value: policy.maxAgentsPerCall, hint: '1 to 10. After this many agents, the fallback number is tried.' });
    const wrap = field({ label: 'Wrap-up time (seconds)', name: 'wrap', type: 'number', value: policy.wrapUpSeconds, hint: 'After a call the agent is not offered another one for this long. 0 for none.' });
    const fallback = field({ label: 'Fallback number', name: 'fallback', value: policy.fallbackNumber ?? '', required: false, inputmode: 'tel', placeholder: 'Optional', hint: 'Tried after the agents, for example a shared customer care line.' });
    const useCampaign = checkbox({ label: 'Then try the customer care number of the campaign', name: 'campaign', checked: policy.useCampaignNumber, hint: 'The number set on the campaign. It is also used when no agent is available at all.' });
    const delay = field({ label: 'Callback due after a failed transfer (minutes)', name: 'delay', type: 'number', value: policy.callbackDelayMinutes, hint: `When nobody takes the call, a callback request is created and due this many minutes later. Default ${policy.defaults.callbackDelayMinutes}.` });
    const errorBox = h('div', { class: 'error', role: 'alert' });
    const save = button({ label: 'Save routing', kind: 'primary', type: 'submit', disabled: !canManage });
    const form = h('form', { class: 'stack', novalidate: true }, h('div', { class: 'form-grid' }, strategy.el, ring.el, max.el, wrap.el, fallback.el, delay.el), useCampaign.el, errorBox, canManage && h('div', null, save));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); errorBox.textContent = '';
      try { await busy(save, () => api.patch(`${base}/routing-policy`, { strategy: strategy.select.value, ringTimeoutSeconds: Number(ring.input.value), maxAgentsPerCall: Number(max.input.value), wrapUpSeconds: Number(wrap.input.value), fallbackNumber: fallback.input.value.trim(), useCampaignNumber: useCampaign.input.checked, callbackDelayMinutes: Number(delay.input.value) })); toast({ title: 'Routing saved', kind: 'ok' }); show(); } catch (err) { errorBox.textContent = err.message; }
    });
    const order = h('ol', { class: 'steps-list' },
      h('li', null, h('strong', null, 'Available agents'), ' who take transfers and are inside their working hours, one after another.'),
      h('li', null, h('strong', null, 'Fallback number'), policy.fallbackNumber ? `: ${policy.fallbackNumber}` : ' (not set).'),
      h('li', null, h('strong', null, 'Customer care number of the campaign'), policy.useCampaignNumber ? '.' : ' (turned off).'),
      h('li', null, h('strong', null, 'Callback request'), ` due in ${policy.callbackDelayMinutes} minutes, with a polite message to the customer.`));
    mount(root, h('div', { class: 'grid grid-2' }, h('section', { class: 'card card-pad stack' }, h('h3', null, 'Transfer routing'), form), h('section', { class: 'card card-pad stack' }, h('h3', null, 'What happens when a customer presses 2'), order, h('p', { class: 'faint' }, 'Each target rings for the time set here. A target that does not answer is recorded in the transfer log and the next one is tried; the customer keeps hearing the line while this happens.'))));
  }

  // ------------------------------------------------------------------ transfer log
  async function logTab(root) {
    const filter = { agentId: '', status: '' };
    const list = await api.get(`${base}/agents?includeArchived=true`);
    const agentSel = selectField({ label: 'Agent', name: 'agent', small: true, value: '', options: [{ value: '', label: 'All agents' }, ...list.items.map((a) => ({ value: a.id, label: a.name }))], onChange: (v) => { filter.agentId = v; load(); } }).el;
    const statusSel = selectField({ label: 'Result', name: 'status', small: true, value: '', options: [{ value: '', label: 'Any result' }, ...Object.entries({ completed: 'Completed', no_answer: 'No answer', busy: 'Busy', failed: 'Failed', abandoned: 'Customer hung up' }).map(([value, label]) => ({ value, label }))], onChange: (v) => { filter.status = v; load(); } }).el;
    const table = h('div');
    mount(root, h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Transfer log'), h('div', { class: 'row-wrap' }, agentSel, statusSel)), table));
    async function load() {
      mount(table, h('div', { class: 'card-pad' }, skeleton(3)));
      const q = new URLSearchParams({ limit: '50' }); if (filter.agentId) q.set('agentId', filter.agentId); if (filter.status) q.set('status', filter.status);
      const r = await api.get(`${base}/agent-transfers?${q}`);
      if (!r.items.length) { mount(table, emptyState({ iconName: 'headset', title: 'No transfers yet', text: 'Every target tried for a transfer shows here: who was rung, how long it rang and what happened.' })); return; }
      mount(table, h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Order'), h('th', null, 'Tried'), h('th', null, 'Result'), h('th', null, 'Rang'), h('th', null, 'Talked'))),
        h('tbody', null, ...r.items.map((t) => h('tr', null, h('td', { class: 'faint' }, formatDateTime(t.offeredAt, tz)), h('td', null, t.externalOrderId ?? '-'), h('td', null, h('div', null, t.agentName ?? TARGET_LABEL[t.targetKind]), h('div', { class: 'faint' }, `Target ${t.position + 1}${t.targetPhone ? `, ${t.targetPhone}` : ''}`)), h('td', null, transferBadge(t.status)), h('td', { class: 'num' }, seconds(t.ringSeconds)), h('td', { class: 'num' }, seconds(t.durationSeconds))))))));
    }
    await load();
  }

  // ------------------------------------------------------------------ my console
  async function consoleTab(root) {
    const [me, transfers, callbacks] = await Promise.all([api.get(`${base}/agents/me`), ctx.can('calls.read.assigned') ? api.get(`${base}/agents/me/transfers`) : { items: [] }, api.get(`${base}/agents/me/callbacks`)]);
    if (!me.agent) { mount(root, h('div', { class: 'card' }, emptyState({ iconName: 'headset', title: 'No agent profile is linked to your account', text: 'Ask a supervisor to link your sign-in to an agent profile. Then you can set your availability here and see the calls transferred to you.' }))); return; }
    const a = me.agent;
    const toggle = async (available) => { try { await api.post(`${base}/agents/me/availability`, { available }); show(); } catch (e) { fail('Could not change your availability')(e); } };
    const statusCard = h('section', { class: 'card card-pad stack' },
      h('div', { class: 'row-wrap' }, h('h3', null, 'My status'), agentStateBadge(a.state), !a.onSchedule && badge('Outside your working hours', 'warn')),
      h('p', { class: 'muted' }, a.state === 'AVAILABLE' ? 'Customers who press 2 can be connected to you.' : a.state === 'WRAP_UP' ? 'You are finishing up after a call. Press Ready when you can take the next one.' : a.state === 'OFFLINE' ? 'You will not receive calls.' : 'You are on a call.'),
      h('div', { class: 'row-wrap' }, ['OFFLINE', 'WRAP_UP'].includes(a.state) && button({ label: a.state === 'WRAP_UP' ? 'Ready' : 'Go available', kind: 'primary', onClick: () => toggle(true) }), ['AVAILABLE', 'WRAP_UP'].includes(a.state) && button({ label: 'Go offline', onClick: () => toggle(false) })),
      h('p', { class: 'faint' }, `Your phone number: ${a.phone}. Today: ${a.today.offered} offered, ${a.today.connected} taken, ${a.today.missed} missed.`));
    const bench = await agentWorkbench(ctx, { base, tz, show: () => show() }); // Phase 8: screen-pop, notes, dispositions, quality inbox, softphone
    const transferRows = transfers.items.map((t) => h('tr', null, h('td', { class: 'faint' }, formatDateTime(t.offeredAt, tz)), h('td', null, h('div', null, t.context?.orderNumber ?? t.externalOrderId ?? '-'), t.context && h('div', { class: 'faint' }, `${t.context.customerFirstName ?? 'Customer'}, ${t.context.items.map((i) => `${i.quantity} x ${i.name}`).join(', ')}`)), h('td', { class: 'num' }, t.context ? money(t.context.totalMinor, t.context.currency) : '-'), h('td', null, transferBadge(t.status)), h('td', { class: 'cell-actions' }, ['ringing', 'connected', 'completed'].includes(t.status) && button({ label: t.status === 'completed' ? 'Notes and outcome' : 'Open', size: 'sm', onClick: () => bench.openCall(t.callId, t.context?.orderNumber ?? t.externalOrderId) }))));
    const transferCard = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Calls transferred to me')), transfers.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'Order'), h('th', null, 'Total'), h('th', null, 'Result'), h('th', null, ''))), h('tbody', null, ...transferRows))) : emptyState({ iconName: 'phone', title: 'Nothing yet', text: 'Calls transferred to you appear here with the order the customer is calling about. Customer phone numbers are not shown on transferred calls.' }));
    function complete(cb) {
      const note = field({ label: 'Note (optional)', name: 'note', required: false, maxlength: 300, placeholder: 'What was agreed' });
      const submit = button({ label: 'Mark as done', kind: 'primary', onClick: () => form.requestSubmit() });
      const form = h('form', { class: 'stack' }, note.el);
      const dialog = openModal({ title: `Callback for order ${cb.externalOrderId ?? ''}`, description: 'Confirm that you called the customer back.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
      form.addEventListener('submit', async (e) => { e.preventDefault(); try { await busy(submit, () => api.post(`${base}/agents/me/callbacks/${cb.id}/complete`, { note: note.input.value })); dialog.close(); toast({ title: 'Callback completed', kind: 'ok' }); show(); } catch (err) { note.setError(err.message); } });
    }
    const cbRows = callbacks.items.map((cb) => h('tr', null, h('td', null, cb.customerName ?? 'Customer', h('div', { class: 'faint' }, `Order ${cb.externalOrderId ?? '-'}`)), h('td', { class: 'num' }, cb.phone ?? '-'), h('td', null, cb.overdue ? badge(`Overdue, was due ${timeAgo(cb.dueAt)}`, 'bad') : badge(`Due ${formatDateTime(cb.dueAt, tz)}`, 'info')), h('td', { class: 'cell-actions' }, button({ label: 'Done', size: 'sm', onClick: () => complete(cb) }))));
    const cbCard = h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Callbacks to make'), h('span', { class: 'faint' }, 'Each time you open this list it is recorded, because it shows customer phone numbers.')), callbacks.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Customer'), h('th', null, 'Phone'), h('th', null, 'Due'), h('th', null, ''))), h('tbody', null, ...cbRows))) : emptyState({ iconName: 'check', title: 'No callbacks waiting', text: 'When a transfer fails, the customer is promised a callback and it shows here.' }));
    mount(root, h('div', { class: 'stack' }, statusCard, transferCard, cbCard, ...bench.cards));
  }

  void AGENT_STATE_LABEL;
  await show();
}
