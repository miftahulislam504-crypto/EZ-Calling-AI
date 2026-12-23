import { h, mount, banner, badge, button, busy, emptyState, selectField, field, skeleton, toast, confirmDialog } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { checkbox, envBadge } from '../lib/integration-ui.js';
import { money } from '../lib/voice-ui.js';

// Provider routing and failover (Phase 8, plan 6.3): the order accounts are tried in, what each one has been doing, what each costs, and advice.

const STRATEGY_HELP = {
  priority: 'Accounts are tried in the order you set. Use this when one account is your main line and the others are spares.',
  lowest_cost: 'The cheapest account for a one minute call is tried first, using the rates saved on each account.',
  best_health: 'The account that has failed least in the last 24 hours is tried first. An account with little history counts as average.',
  weighted: 'Calls are shared between accounts by weight. A call always lands on the same account when it is retried.',
};
const STRATEGY_LABEL = { priority: 'Priority order', lowest_cost: 'Lowest estimated cost', best_health: 'Best recent health', weighted: 'Weighted share' };
const REASON = { missing_capability: 'Missing a required capability', circuit_open: 'Paused after repeated failures', capacity: 'No room right now', member_off: 'Turned off in the route', purpose_not_allowed: 'Not cleared for this kind of call', not_active: 'Account is not active' };
const ADVICE_KIND = { info: 'info', warn: 'warn', ok: 'ok' };
const REQUIRE_LABEL = { supportsDtmf: 'Keypad input', supportsTts: 'Text-to-speech', supportsAudioPlayback: 'Recordings', supportsTransfer: 'Transfer to agents', supportsMediaStreaming: 'Live audio', supportsRecording: 'Call recording', supportsCallerIdSelection: 'Caller ID choice' };
const healthKind = (n) => (n >= 85 ? '' : n >= 60 ? 'warn' : 'bad');

/** A card for the voice providers tab. `reload` re-renders the whole tab. */
// Width goes through the style object: the content security policy blocks style attributes.
function healthFill(score) { const s = h('span'); s.style.width = `${score}%`; return s; }

export async function providerRoutingSection(ctx, { base }) {
  const holder = h('section', { class: 'card', 'data-testid': 'provider-routing' }, h('div', { class: 'card-pad' }, skeleton(3)));
  const state = { environment: 'test' };
  const edit = ctx.can('routing.manage');
  const fail = (title) => (e) => toast({ title, body: e.details?.map((d) => d.message).join(' ') || e.message, kind: 'bad' });

  async function draw() {
    mount(holder, h('div', { class: 'card-pad' }, skeleton(4)));
    const env = state.environment;
    let r; let accounts; let health; let costs; let advice;
    try {
      [r, accounts, health, costs, advice] = await Promise.all([api.get(`${base}/provider-route?environment=${env}`), api.get(`${base}/provider-accounts`), api.get(`${base}/provider-health?environment=${env}`), api.get(`${base}/provider-costs?environment=${env}`), api.get(`${base}/provider-route/advice?environment=${env}`)]);
    } catch (e) { mount(holder, h('div', { class: 'card-pad' }, banner('bad', e.message))); return; }
    const mine = accounts.items.filter((a) => a.environment === env && a.status !== 'disabled');
        const route = r.route;
    const envSel = selectField({ label: 'Environment', name: 'env', small: true, value: env, options: [{ value: 'test', label: 'Test' }, { value: 'live', label: 'Live' }], onChange: (v) => { state.environment = v; draw(); } });

    // ---- the editor works on a copy of the members; saving sends the whole route
    const draft = route ? route.members.map((m) => ({ ...m })) : mine.filter((a) => a.status === 'active').map((a, i) => ({ accountId: a.id, label: a.label, priority: i + 1, weight: 1, enabled: true, purposes: ['transactional', 'promotional'], accountStatus: a.status }));
    const strategy = selectField({ label: 'How to order the accounts', name: 'strategy', value: route?.strategy ?? 'priority', options: r.strategies.map((s) => ({ value: s, label: STRATEGY_LABEL[s] })), hint: STRATEGY_HELP[route?.strategy ?? 'priority'], onChange: (v) => { strategy.el.querySelector('.hint').textContent = STRATEGY_HELP[v]; } });
    const strict = checkbox({ label: 'Use only these accounts', name: 'strict', checked: route?.strict ?? false, hint: 'Off: an active account that is not listed can still be used after the listed ones.' });
    const pin = checkbox({ label: 'Respect the account chosen on a campaign', name: 'pin', checked: route?.pinPreferred ?? true, hint: 'A campaign that names an account keeps using it first.' });
    const requires = r.requires.map((k) => ({ k, box: checkbox({ label: REQUIRE_LABEL[k] ?? k, name: k, checked: route?.requires.includes(k) ?? false }) }));
    const listBox = h('div', { class: 'route-order' });
    const drawList = () => mount(listBox, ...draft.map((m, i) => {
      const a = mine.find((x) => x.id === m.accountId); const hl = health.items.find((x) => x.accountId === m.accountId);
      const up = button({ label: 'Up', size: 'sm', disabled: i === 0 || !edit, onClick: () => { [draft[i - 1], draft[i]] = [draft[i], draft[i - 1]]; draft.forEach((d, n) => { d.priority = n + 1; }); drawList(); } });
      const down = button({ label: 'Down', size: 'sm', disabled: i === draft.length - 1 || !edit, onClick: () => { [draft[i + 1], draft[i]] = [draft[i], draft[i + 1]]; draft.forEach((d, n) => { d.priority = n + 1; }); drawList(); } });
      const on = checkbox({ label: 'In use', name: `on${i}`, checked: m.enabled }); on.input.disabled = !edit; on.input.addEventListener('change', () => { m.enabled = on.input.checked; drawList(); });
      const tx = checkbox({ label: 'Transactional', name: `tx${i}`, checked: m.purposes.includes('transactional') }); const pr = checkbox({ label: 'Promotional', name: `pr${i}`, checked: m.purposes.includes('promotional') });
      for (const c of [tx, pr]) { c.input.disabled = !edit; c.input.addEventListener('change', () => { m.purposes = [tx.input.checked && 'transactional', pr.input.checked && 'promotional'].filter(Boolean); }); }
      const weight = field({ label: 'Weight', name: `w${i}`, type: 'number', value: String(m.weight), readonly: !edit }); weight.input.addEventListener('input', () => { m.weight = Math.max(1, Math.min(100, Number(weight.input.value) || 1)); });
      return h('div', { class: `route-member${m.enabled ? '' : ' is-off'}`, 'data-testid': 'route-member' },
        h('div', { class: 'rank' }, String(i + 1)),
        h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', null, a?.label ?? m.label), a && badge(a.status, a.status === 'active' ? 'ok' : 'warn'), hl?.circuitOpen && badge('Paused after failures', 'bad'), hl && badge(`Health ${hl.score}`, hl.score >= 85 ? 'ok' : hl.score >= 60 ? 'warn' : 'bad')),
          h('div', { class: 'row-wrap' }, on.el, tx.el, pr.el, h('div', { class: 'w-110' }, weight.el))),
        edit && h('div', { class: 'row-wrap' }, up, down));
    }));
    drawList();
    const err = h('div', { class: 'error', role: 'alert' });
    const save = button({ label: route ? 'Save route' : 'Create route', kind: 'primary', disabled: !edit || draft.length === 0, onClick: async (e) => {
      err.textContent = '';
      try { await busy(e.currentTarget, () => api.put(`${base}/provider-route`, { environment: env, strategy: strategy.select.value, strict: strict.input.checked, pinPreferred: pin.input.checked, requires: requires.filter((x) => x.box.input.checked).map((x) => x.k), members: draft.map((m, i) => ({ accountId: m.accountId, priority: i + 1, weight: m.weight, enabled: m.enabled, purposes: m.purposes.length ? m.purposes : ['transactional', 'promotional'] })) })); toast({ title: 'Route saved' }); draw(); } catch (ex) { err.textContent = ex.details?.map((d) => d.message).join(' ') || ex.message; }
    } });
    const pause = route && edit && button({ label: route.status === 'active' ? 'Pause route' : 'Resume route', onClick: (e) => busy(e.currentTarget, () => api.put(`${base}/provider-route`, { environment: env, status: route.status === 'active' ? 'paused' : 'active' }).then(draw).catch(fail('Could not change the route'))) });
    const remove = route && edit && button({ label: 'Remove route', kind: 'danger', onClick: async () => { if (await confirmDialog({ title: 'Remove this route?', message: 'Calls go back to the default account first, then the other active accounts.', confirmLabel: 'Remove', danger: true })) api.del(`${base}/provider-route?environment=${env}`).then(draw).catch(fail('Could not remove the route')); } });

    // ---- a dry run
    const previewBox = h('div', { class: 'stack-sm' });
    const purpose = selectField({ label: 'Kind of call', name: 'purpose', small: true, value: 'transactional', options: [{ value: 'transactional', label: 'Transactional' }, { value: 'promotional', label: 'Promotional' }] });
    const runPreview = button({ label: 'Show which account is used next', onClick: async (e) => {
      try {
        const p = await busy(e.currentTarget, () => api.post(`${base}/provider-route/preview`, { environment: env, purpose: purpose.select.value }));
        mount(previewBox, p.chosenAccountId ? banner('ok', `The next call would use ${p.candidates.find((c) => c.accountId === p.chosenAccountId).label}.`) : banner('bad', 'No account can carry a call right now.'),
          h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Order', 'Account', 'Estimated cost, 1 min', 'Health', 'Result'].map((x) => h('th', null, x)))),
            h('tbody', null, ...p.candidates.map((c) => h('tr', null, h('td', { class: 'num' }, c.position), h('td', null, c.label), h('td', { class: 'num' }, money(c.estimatedCostMinor, 'BDT')), h('td', null, c.healthSampled ? c.healthScore : `${c.healthScore} (little history)`), h('td', null, c.eligible ? (c.accountId === p.chosenAccountId ? badge('Used next', 'ok') : badge('Spare', 'plain')) : badge(REASON[c.reason] ?? c.reason, 'warn'))))))),
          ...(p.excluded.length ? [h('p', { class: 'faint' }, `Left out: ${p.excluded.map((x) => `${x.label} (${REASON[x.reason] ?? x.reason})`).join(', ')}.`)] : []));
      } catch (ex) { fail('Could not run the check')(ex); }
    } });

    // ---- health and cost
    const costBy = Object.fromEntries(costs.items.map((c) => [c.accountId, c]));
    const healthTable = health.items.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ...['Account', 'Health', 'Calls', 'Answered', 'Refused or timed out', 'Setup time', 'Est. 1 min call', 'Observed per minute'].map((x) => h('th', null, x)))),
      h('tbody', null, ...health.items.filter((x) => x.environment === env).map((x) => { const c = costBy[x.accountId] ?? null; return h('tr', null,
        h('td', null, h('div', { class: 'name' }, x.label), h('div', { class: 'row-wrap' }, x.circuitOpen && badge('Paused', 'bad'), x.isDefault && badge('Default', 'accent'))),
        h('td', null, h('div', { class: 'row-wrap' }, h('div', { class: `health-bar ${healthKind(x.score)}`, role: 'img', 'aria-label': `Health ${x.score} of 100` }, healthFill(x.score)), h('span', { class: 'num' }, String(x.score)), !x.sampled && h('span', { class: 'faint' }, 'little history'))),
        h('td', { class: 'num' }, x.attempts), h('td', { class: 'num' }, x.answerRate === null ? '-' : `${x.answerRate}%`), h('td', { class: 'num' }, `${x.refused + x.timeouts}`), h('td', { class: 'num' }, x.averageSetupSeconds === null ? '-' : `${x.averageSetupSeconds} s`),
        h('td', { class: 'num' }, c ? money(c.estimatedPerMinuteCallMinor, c.currency) : '-'), h('td', { class: 'num' }, c?.observedPerMinuteMinor ? money(c.observedPerMinuteMinor, c.currency) : '-')); })))) : emptyState({ iconName: 'phone', title: 'No accounts', text: 'Add a voice provider account above.' });

    mount(holder,
      h('div', { class: 'card-head' }, h('div', { class: 'row-wrap' }, h('h3', null, 'Provider routing and failover'), envBadge(env), route ? badge(route.status === 'active' ? 'Route active' : 'Route paused', route.status === 'active' ? 'ok' : 'warn') : badge('No route saved', 'plain')), envSel.el),
      h('div', { class: 'card-body stack' },
        banner('info', h('strong', null, 'How failover works. '), 'A route only chooses the order. An account that is paused after failures or is out of capacity is skipped, and a call moves to another account only when it is certain that no call was created at the first one. A timeout is checked with the provider first, so a customer is never called twice.'),
        h('div', { class: 'stack-sm' }, h('h4', null, 'Advice'), ...advice.advice.map((a) => banner(ADVICE_KIND[a.severity] ?? 'info', a.message))),
        mine.length === 0 ? emptyState({ iconName: 'phone', title: `No ${env} accounts`, text: 'Add a provider account first. A route needs at least one.' }) : h('div', { class: 'stack' },
          h('div', { class: 'form-grid' }, strategy.el), h('div', { class: 'stack-sm' }, h('h4', null, 'Accounts, first tried at the top'), listBox, !route && h('p', { class: 'faint' }, 'No route is saved yet. Calls use the default account first. Save to make this order and these limits official.')),
          h('div', { class: 'form-grid' }, strict.el, pin.el), h('div', { class: 'stack-sm' }, h('div', { class: 'faint' }, 'Every account in the route must have'), h('div', { class: 'check-grid' }, ...requires.map((x) => x.box.el))),
          err, edit ? h('div', { class: 'row-wrap' }, save, pause, remove) : h('p', { class: 'faint' }, 'Your role can read the route but not change it.')),
        h('div', { class: 'stack-sm' }, h('h4', null, 'Check the route'), h('div', { class: 'row-wrap' }, purpose.el, runPreview), previewBox),
        h('div', { class: 'stack-sm' }, h('h4', null, 'Health and cost, last 24 hours'), healthTable, h('p', { class: 'faint' }, costs.note))));
  }
  await draw();
  return holder;
}
