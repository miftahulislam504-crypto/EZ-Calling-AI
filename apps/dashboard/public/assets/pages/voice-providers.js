import { h, icon, badge, banner, emptyState, button, busy, field, selectField, openModal, confirmDialog, toast, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { codeBlock, envBadge, kvList, showSecretOnce } from '../lib/integration-ui.js';
import { money } from '../lib/voice-ui.js';
import { providerRoutingSection } from './provider-routing.js';

const STATUS_KIND = { active: 'ok', paused: 'warn', disabled: 'bad' };

/** The "Voice providers" tab of the Integrations page. */
export async function voiceProvidersTab(ctx, box, { base, tz, canManage, reload }) {
  const r = await api.get(`${base}/provider-accounts`);
  const fail = (title) => (e) => toast({ title, body: e.details?.map((d) => d.message).join(' ') || e.message, kind: 'bad' });
  const caps = (c) => ['supportsDtmf:Keypad', 'supportsTts:Text-to-speech', 'supportsAudioPlayback:Recordings', 'supportsTransfer:Transfer', 'supportsRecording:Call recording', 'supportsMediaStreaming:Live audio'].map((x) => x.split(':')).filter(([k]) => c[k]).map(([, t]) => t);

  const card = (a) => h('section', { class: 'card', 'data-testid': 'provider-account' },
    h('div', { class: 'card-head' }, h('div', { class: 'row-wrap' }, h('h3', null, a.label), envBadge(a.environment), badge(a.status[0].toUpperCase() + a.status.slice(1), STATUS_KIND[a.status]), a.isDefault && badge('Default', 'accent'), a.circuitOpenUntil && badge('Paused by the circuit breaker', 'bad')),
      canManage && h('div', { class: 'row-wrap' }, button({ label: 'Test connection', size: 'sm', onClick: async (ev) => { await busy(ev.currentTarget, () => api.post(`${base}/provider-accounts/${a.id}/test`, {})).then((t) => toast({ title: t.ok ? 'The provider answered' : 'The provider did not answer', body: t.detail, kind: t.ok ? 'ok' : 'bad' })).catch(fail('Test failed')); } }),
        button({ label: 'Edit', size: 'sm', onClick: () => edit(a) }), button({ label: a.status === 'active' ? 'Pause' : 'Activate', size: 'sm', onClick: async () => { await api.patch(`${base}/provider-accounts/${a.id}`, { status: a.status === 'active' ? 'paused' : 'active' }).then(() => reload()).catch(fail('Could not change the account')); } }))),
    h('div', { class: 'card-body stack' }, h('div', { class: 'grid grid-2' },
      kvList([['Provider', a.provider], ['Caller ID', a.callerId ?? 'Provider default'], ['Capabilities', h('div', { class: 'chips' }, ...caps(a.capabilities).map((t) => h('span', { class: 'chip' }, t)))], ['Health', a.lastFailureAt && (!a.lastSuccessAt || a.lastFailureAt > a.lastSuccessAt) ? `Last failure ${timeAgo(a.lastFailureAt)}: ${a.lastError}` : a.lastSuccessAt ? `Last success ${timeAgo(a.lastSuccessAt)}` : 'No calls yet']]),
      kvList([['Calls at once', a.concurrencyLimit], ['Calls per minute', a.rateLimitPerMinute], ['Rate', `${money(a.ratePerMinuteMinor, a.currency)} per minute, billed in ${a.billingIncrementSeconds} s steps`], ['Fee per attempt', money(a.attemptFeeMinor, a.currency)]])),
      h('div', { class: 'stack-sm' }, h('div', { class: 'faint' }, 'Callback URL. Give this to the provider. Callbacks are accepted only when signed with the webhook secret.'), codeBlock(a.webhookUrl, 'Callback URL'),
        h('div', { class: 'row-wrap' }, h('span', { class: 'faint' }, `Webhook secret ends in ${a.webhookHint}`), canManage && button({ label: 'Rotate secret', size: 'sm', onClick: () => rotate(a) })))));

  function form(existing) {
    const f = {
      label: field({ label: 'Name', name: 'label', value: existing?.label ?? '', placeholder: 'Main line' }), caller: field({ label: 'Caller ID', name: 'callerId', value: existing?.callerId ?? '', required: false, placeholder: '+8809600000000', hint: 'The number customers see. Must be approved by your provider.' }),
      conc: field({ label: 'Calls at the same time', name: 'concurrencyLimit', type: 'number', value: String(existing?.concurrencyLimit ?? 5), inputmode: 'numeric' }), rpm: field({ label: 'Calls per minute', name: 'rateLimitPerMinute', type: 'number', value: String(existing?.rateLimitPerMinute ?? 60), inputmode: 'numeric' }),
      rate: field({ label: 'Rate per connected minute (BDT)', name: 'rate', type: 'number', value: String((existing?.ratePerMinuteMinor ?? 100) / 100), inputmode: 'decimal', hint: 'From your provider contract. Used to estimate cost.' }), step: field({ label: 'Billing step (seconds)', name: 'billingIncrementSeconds', type: 'number', value: String(existing?.billingIncrementSeconds ?? 60), inputmode: 'numeric' }),
      fee: field({ label: 'Fee per attempt (BDT)', name: 'fee', type: 'number', value: String((existing?.attemptFeeMinor ?? 0) / 100), inputmode: 'decimal', hint: 'Charged even when nobody answers, if your provider does that.' }),
    };
    return f;
  }
  const toBody = (f) => ({ label: f.label.input.value.trim(), ...(f.caller.input.value.trim() ? { callerId: f.caller.input.value.trim() } : {}), concurrencyLimit: Number(f.conc.input.value), rateLimitPerMinute: Number(f.rpm.input.value), ratePerMinuteMinor: Math.round(Number(f.rate.input.value) * 100), billingIncrementSeconds: Number(f.step.input.value), attemptFeeMinor: Math.round(Number(f.fee.input.value) * 100) });
  const rename = { concurrencyLimit: 'conc', rateLimitPerMinute: 'rpm', ratePerMinuteMinor: 'rate', attemptFeeMinor: 'fee', callerId: 'caller' };
  const showErrors = (ex, f, err) => { const m = ex.fieldErrors?.() ?? {}; let applied = false; for (const [p, msg] of Object.entries(m)) { const t = f[rename[p] ?? p]; if (t) { t.setError(msg); applied = true; } } if (!applied) err.textContent = ex.message; };

  function create() {
    const f = form(null);
    const provider = selectField({ label: 'Provider', name: 'provider', value: 'sandbox', options: r.kinds.map((k) => ({ value: k.key, label: k.label })), hint: 'Only the sandbox is installed. A live provider is added after the real-network provider test.' });
    const environment = selectField({ label: 'Environment', name: 'environment', value: 'test', options: [{ value: 'test', label: 'Test' }, { value: 'live', label: 'Live' }] });
    const err = h('div', { class: 'error', role: 'alert' });
    const submit = button({ label: 'Add account', kind: 'primary', onClick: () => formEl.requestSubmit() });
    const formEl = h('form', { class: 'stack', onSubmit: async (e) => { e.preventDefault(); err.textContent = '';
      try { const res = await busy(submit, () => api.post(`${base}/provider-accounts`, { provider: provider.select.value, environment: environment.select.value, ...toBody(f) })); dialog.close(); toast({ title: 'Provider account added' });
        await showSecretOnce({ title: 'Callback signing secret', description: `Callbacks from ${res.account.label} must be signed with this secret.`, label: 'Webhook secret', secret: res.webhookSecret, note: `Callback URL: ${res.account.webhookUrl}` }); reload(); } catch (ex) { showErrors(ex, f, err); } } },
      h('div', { class: 'form-grid' }, provider.el, environment.el, f.label.el, f.caller.el, f.conc.el, f.rpm.el, f.rate.el, f.step.el, f.fee.el), err);
    const dialog = openModal({ title: 'Add a voice provider account', content: formEl, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit], wide: true });
  }
  function edit(a) {
    const f = form(a); const err = h('div', { class: 'error', role: 'alert' });
    const submit = button({ label: 'Save', kind: 'primary', onClick: () => formEl.requestSubmit() });
    const formEl = h('form', { class: 'stack', onSubmit: async (e) => { e.preventDefault(); err.textContent = ''; try { await busy(submit, () => api.patch(`${base}/provider-accounts/${a.id}`, toBody(f))); dialog.close(); toast({ title: 'Saved' }); reload(); } catch (ex) { showErrors(ex, f, err); } } },
      h('div', { class: 'form-grid' }, f.label.el, f.caller.el, f.conc.el, f.rpm.el, f.rate.el, f.step.el, f.fee.el), err);
    const dialog = openModal({ title: `Edit ${a.label}`, content: formEl, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit], wide: true });
  }
  async function rotate(a) {
    if (!(await confirmDialog({ title: 'Rotate the webhook secret?', message: 'The old secret stops working immediately. Update your provider with the new one straight away or its callbacks will be refused.', confirmLabel: 'Rotate', danger: true }))) return;
    try { const res = await api.post(`${base}/provider-accounts/${a.id}/rotate-webhook-secret`, {}); await showSecretOnce({ title: 'New webhook secret', description: `For ${a.label}.`, label: 'Webhook secret', secret: res.webhookSecret }); reload(); } catch (ex) { fail('Could not rotate')(ex); }
  }

  const DIGITS = [['1', 'confirm'], ['2', 'agent'], ['3', 'cancel'], ['4', 'no_answer'], ['5', 'busy'], ['6', 'invalid_input'], ['7', 'no_input'], ['8', 'hangup'], ['9', 'failed'], ['0', 'agent_unavailable']];
  const scenarios = h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Last digit of the number'), h('th', null, 'What the sandbox does'))),
    h('tbody', null, ...DIGITS.map(([digit, key]) => h('tr', null, h('td', { class: 'num' }, digit), h('td', null, r.sandbox.scenarios[key]))))));
  const routingHolder = h('div');
  if (ctx.can('routing.read')) providerRoutingSection(ctx, { base }).then((el) => mount(routingHolder, el)).catch(() => {}); // Phase 8: routing and failover
  mount(box, h('div', { class: 'stack' },
    banner('info', h('strong', null, 'Test and live are separate. '), 'The test environment always uses the sandbox, which simulates a telephone network and never places a real call. The live environment never uses it. A live telephony provider is added after the real-network provider test in the Phase 0 documents.'),
    h('div', { class: 'row-wrap' }, h('h3', null, 'Voice provider accounts'), h('span', { class: 'spacer' }), canManage && button({ label: 'Add account', iconName: 'plus', kind: 'primary', onClick: create })),
    r.items.length ? h('div', { class: 'stack' }, ...r.items.map(card)) : h('div', { class: 'card' }, emptyState({ iconName: 'phone', title: 'No voice provider yet', text: 'Add a sandbox account to run test calls end to end. Campaigns cannot be activated without one.', action: canManage ? button({ label: 'Add a sandbox account', kind: 'primary', onClick: create }) : undefined })),
    routingHolder,
    h('details', { class: 'doc-details' }, h('summary', null, 'Sandbox scenarios'), h('p', { class: 'muted' }, 'In the test environment the last digit of the customer phone number decides what the simulated customer does. A test call from Campaigns lets you pick the scenario instead.'), scenarios)));
  void icon; void formatDateTime; void tz;
}
