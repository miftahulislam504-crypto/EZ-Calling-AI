import { h, icon, badge, banner, pageHead, skeleton, errorState, button, busy, field, selectField, applyFieldErrors, openModal, confirmDialog, toast, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime } from '../lib/format.js';
import { checkbox, envBadge, kvList } from '../lib/integration-ui.js';
import { bangla } from '../lib/voice-ui.js';
import { navigate } from '../lib/router.js';

const GAP_LABELS = [['no_answer', 'No answer'], ['busy', 'Line busy'], ['no_input', 'No key pressed'], ['invalid_input', 'Invalid key'], ['hangup', 'Hung up']];
const SCENARIOS = [
  ['confirm', 'Answers and presses 1 (confirm)'], ['agent', 'Presses 2 and the transfer connects'], ['cancel', 'Presses 3 (cancellation request)'], ['no_answer', 'Rings and nobody answers'], ['busy', 'Line is busy'],
  ['invalid_input', 'Presses an invalid key twice'], ['no_input', 'Presses nothing twice'], ['hangup', 'Answers and hangs up'], ['failed', 'Network failure while ringing'], ['agent_unavailable', 'Presses 2 and nobody takes the transfer'],
];
const STATUS = { draft: ['Draft', 'plain'], active: ['Active', 'ok'], paused: ['Paused', 'warn'] };

export async function campaignsPage(ctx, el) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const canManage = ctx.can('campaigns.manage');
  const body = h('div', { class: 'stack' });
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Campaigns', description: 'The order confirmation campaign: when to call, how often to retry, what the customer hears and where key 2 goes. Nothing is dialed until a campaign is active.' }), body));
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });

  async function show() {
    mount(body, h('div', { class: 'card card-pad' }, skeleton(4)));
    try {
      const r = await api.get(`${base}/campaigns`);
      mount(body, ...r.items.sort((a, b) => b.environment.localeCompare(a.environment)).map(card));
    } catch (e) { mount(body, errorState(e, show)); }
  }

  const card = (c) => {
    const [label, kind] = STATUS[c.status];
    const checks = h('ul', { class: 'check-list' }, ...c.readiness.checks.map((k) => h('li', { class: `check-item ${k.ok ? 'done' : ''}` }, h('span', { class: 'tick' }, icon(k.ok ? 'check' : 'info', { size: 14 })), h('div', null, h('div', { class: 'd' }, k.text)))));
    const gaps = GAP_LABELS.map(([k, t]) => `${t}: ${c.retryGaps[k]} min`).join(', ');
    const actions = [];
    if (canManage) {
      actions.push(button({ label: 'Edit settings', onClick: () => edit(c) }));
      actions.push(button({ label: 'Place a test call', iconName: 'phone', onClick: () => testCall(c) }));
      if (c.status === 'active') actions.push(button({ label: 'Pause', onClick: () => setStatus(c, 'paused') }));
      else actions.push(button({ label: c.status === 'paused' ? 'Resume' : 'Activate', kind: 'primary', disabled: !c.readiness.ready, onClick: () => setStatus(c, 'active') }));
    }
    return h('section', { class: 'card', 'data-testid': `campaign-${c.environment}` },
      h('div', { class: 'card-head' }, h('div', { class: 'row-wrap' }, h('h3', null, c.name), envBadge(c.environment), badge(label, kind)), h('div', { class: 'row-wrap' }, ...actions)),
      h('div', { class: 'card-body stack' },
        c.environment === 'live' && !c.readiness.ready && banner('info', 'The live environment needs a real voice provider. The sandbox never places real calls. A live provider is added after the real-network provider test described in the Phase 0 documents.'),
        h('div', { class: 'grid grid-2' },
          kvList([['Starts', `${c.delayMinutes} minutes after the order is placed`], ['Attempts', `${c.maxAttempts} in all`], ['Retry gaps', gaps], ['Customer care number', c.transferNumber ?? 'Not set'], ['Caller ID', c.callerId ?? 'Provider default']]),
          kvList([['Greeting', bangla(c.greeting)], ['Spoken business name', c.spokenName ? bangla(c.spokenName) : 'Same as the workspace name'], ['Counts as essential', c.essential ? 'Yes, only a full Do Not Call entry blocks it' : 'No, any opt-out blocks it'], ['Activated', c.activatedAt ? formatDateTime(c.activatedAt, tz) : 'Never'], ['Test notice', c.settings?.playTestNotice ? 'Played first' : 'Off']])),
        h('div', null, h('h4', null, 'Before you activate'), checks)));
  };

  async function setStatus(c, status) {
    if (status === 'active' && c.environment === 'live' && !(await confirmDialog({ title: 'Activate the live campaign?', message: 'Real customers will be called for new orders from now on. Quiet hours and contact limits still apply.', confirmLabel: 'Activate' }))) return;
    await api.post(`${base}/campaigns/${c.id}/status`, { status }).then(() => { toast({ title: status === 'active' ? 'Campaign is active' : 'Campaign paused' }); show(); }).catch(fail('Could not change the campaign'));
  }

  function edit(c) {
    const f = {
      delay: field({ label: 'Start after (minutes)', name: 'delay', type: 'number', value: String(c.delayMinutes), inputmode: 'numeric', hint: 'Measured from when the order was placed. The default is 60.' }),
      attempts: field({ label: 'Attempts in all', name: 'maxAttempts', type: 'number', value: String(c.maxAttempts), inputmode: 'numeric', hint: '1 to 10' }),
      greeting: field({ label: 'Greeting (Bangla)', name: 'greeting', value: c.greeting, hint: 'The first word the customer hears. Keep it neutral unless your customers expect otherwise.' }),
      spoken: field({ label: 'Business name as spoken (Bangla)', name: 'spokenName', value: c.spokenName ?? '', required: false, hint: 'Leave empty to use the workspace name. Use Bangla spelling for clear pronunciation.' }),
      care: field({ label: 'Customer care number', name: 'transferNumber', value: c.transferNumber ?? '', required: false, placeholder: '+8801XXXXXXXXX', hint: 'Where key 2 transfers the call. Without it, key 2 leaves a callback request.' }),
      caller: field({ label: 'Caller ID', name: 'callerId', value: c.callerId ?? '', required: false, hint: 'Must be approved for your provider. Leave empty for the provider default.' }),
    };
    const gapFields = Object.fromEntries(GAP_LABELS.map(([k, t]) => [k, field({ label: `Wait after: ${t.toLowerCase()} (minutes)`, name: `gap_${k}`, type: 'number', value: String(c.retryGaps[k]), inputmode: 'numeric' })]));
    const priority = selectField({ label: 'Call priority', name: 'priority', value: c.priority ?? 'normal', options: [{ value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }, { value: 'low', label: 'Low' }], hint: 'When several calls are due at the same moment and there is room for only some, higher priority calls go first.' });
    const notice = checkbox({ label: 'Play a test notice first', name: 'playTestNotice', checked: Boolean(c.settings?.playTestNotice), hint: 'For provider tests, so listeners know the call is a test.' });
    const essential = checkbox({ label: 'Treat this as an essential service call', name: 'essential', checked: c.essential, hint: 'Only if your legal advisor confirms it. An essential call is blocked by a full Do Not Call entry but not by a normal opt-out.' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = button({ label: 'Save settings', kind: 'primary', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', onSubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const patch = {
        delayMinutes: Number(f.delay.input.value), maxAttempts: Number(f.attempts.input.value), greeting: f.greeting.input.value.trim(), spokenName: f.spoken.input.value.trim(), transferNumber: f.care.input.value.trim(), callerId: f.caller.input.value.trim(),
        retryGaps: Object.fromEntries(GAP_LABELS.map(([k]) => [k, Number(gapFields[k].input.value)])), playTestNotice: notice.input.checked, essential: essential.input.checked, priority: priority.select.value,
      };
      try { await busy(submit, () => api.patch(`${base}/campaigns/${c.id}`, patch)); dialog.close(); toast({ title: 'Settings saved' }); show(); } catch (ex) {
        const all = { delay: f.delay, attempts: f.attempts, greeting: f.greeting, spoken: f.spoken, care: f.care, caller: f.caller };
        const map = ex.fieldErrors?.() ?? {}; const rename = { delayMinutes: 'delay', maxAttempts: 'attempts', spokenName: 'spoken', transferNumber: 'care', callerId: 'caller' };
        let applied = false; for (const [path, msg] of Object.entries(map)) { const t = all[rename[path] ?? path]; if (t) { t.setError(msg); applied = true; } }
        if (!applied) err.textContent = ex.message;
      }
    } },
      h('div', { class: 'form-grid' }, f.delay.el, f.attempts.el, f.greeting.el, f.spoken.el, f.care.el, f.caller.el), h('h4', null, 'Retry gaps'), h('div', { class: 'form-grid' }, ...Object.values(gapFields).map((g) => g.el)), priority.el, notice.el, essential.el, err);
    const dialog = openModal({ title: `Settings for ${c.name}`, content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit], wide: true });
  }

  function testCall(c) {
    const phone = field({ label: 'Phone number to call', name: 'phone', value: '', placeholder: '+8801XXXXXXXXX', hint: c.environment === 'test' ? 'The sandbox never places a real call. Its last digit picks what happens unless you choose a scenario below.' : 'A real call is placed to this number.' });
    const scenario = selectField({ label: 'What the simulated customer does', name: 'scenario', value: 'confirm', options: SCENARIOS.map(([value, label]) => ({ value, label })) });
    const own = checkbox({ label: 'This is my own number', name: 'ownNumber', hint: 'Test calls skip consent checks, so use a number you control.' });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = button({ label: 'Place test call', kind: 'primary', iconName: 'phone', onClick: () => form.requestSubmit() });
    const form = h('form', { class: 'stack', onSubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      try { await busy(submit, () => api.post(`${base}/campaigns/${c.id}/test-call`, { phone: phone.input.value.trim(), ...(c.environment === 'test' ? { scenario: scenario.select.value } : { ownNumber: own.input.checked }) })); dialog.close(); toast({ title: 'Test call placed', body: 'Follow it on the Calls page.' }); navigate('/calls'); } catch (ex) { if (!applyFieldErrors(ex, { phone })) err.textContent = ex.message; }
    } }, banner('info', 'A sample order is used: one product, total BDT 1,200.00. Your real orders are not touched and no webhook is sent.'), phone.el, c.environment === 'test' ? scenario.el : own.el, err);
    const dialog = openModal({ title: 'Place a test call', description: `${c.name}. Uses the prompts and settings of this campaign.`, content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
  }

  await show();
}
