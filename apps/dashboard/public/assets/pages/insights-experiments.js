import { h, mount, banner, badge, button, busy, confirmDialog, emptyState, field, openModal, selectField, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { bangla, meter, money, percent, seconds } from '../lib/voice-ui.js';
import { confidenceBadge, tile } from '../lib/insights-ui.js';
import { timeAgo } from '../lib/format.js';

const STATUS_KIND = { draft: 'plain', running: 'accent', paused: 'warn', concluded: 'ok' };
const VERDICT = {
  collecting: 'Collecting calls. No winner is shown until both wordings have reached the planned number of answered calls, so an early lucky streak cannot decide the result.',
  challenger_better: 'The new wording confirms more orders, and the difference is unlikely to be chance.',
  control_better: 'The current wording confirms more orders, and the difference is unlikely to be chance.',
  no_clear_difference: 'No clear difference between the two wordings. Keeping the current one is fine.',
  split_mismatch: 'The calls were not split between the two wordings as planned, so this result is not trusted. Check the data before deciding.',
};
const WINNER_LABEL = { control: 'Current wording kept', challenger: 'New wording chosen', none: 'Neither chosen' };
const shorten = (s) => (s.length > 46 ? `${s.slice(0, 46)}...` : s);
const fail = (title) => (e) => toast({ title, body: e.details?.length ? e.details.map((d) => d.message).join(' ') : e.message, kind: 'bad' });

/** Voice script experiments: two wordings of one prompt on the same kind of calls, judged on how many answered calls end in a confirmation. */
export async function experimentsView({ ctx, base, state }, root) {
  const canManage = ctx.can('insights.manage');
  const refresh = () => experimentsView({ ctx, base, state }, root);
  const r = await api.get(`${base}/insights/experiments?environment=${state.env}`);

  const arm = (title, a, exp, script) => h('div', { class: 'stack-sm' }, h('div', { class: 'row-wrap' }, h('strong', null, title), badge(`Version ${script.version}`, 'plain'), confidenceBadge(a.confidence)),
    h('p', { class: 'prompt-text' }, bangla(script.text)),
    h('div', { class: 'rate-bar' }, meter(Math.min(a.answered / exp.targetPerArm, 1), 'accent'), h('span', { class: 'num' }, `${a.answered} of ${exp.targetPerArm}`)),
    h('div', { class: 'muted' }, `Confirmed ${a.confirmed} of ${a.answered} answered: ${a.confirmationRate === null ? '-' : `${percent(a.confirmationRate)} (${percent(a.low)} to ${percent(a.high)})`}`),
    h('div', { class: 'faint' }, `Cancellation requests ${a.cancellationRequested}. Customer care ${a.agent}. Average call ${seconds(a.averageSeconds)}. Cost ${money(a.costMinor)}.`));

  const card = (e) => {
    const s = e.stats; const actions = [];
    if (canManage) {
      if (['draft', 'paused'].includes(e.status)) actions.push(button({ label: e.status === 'paused' ? 'Resume' : 'Start', kind: 'primary', size: 'sm', onClick: async (ev) => { try { await busy(ev.currentTarget, () => api.post(`${base}/insights/experiments/${e.id}/start`)); toast({ title: 'Experiment running' }); refresh(); } catch (x) { fail('Could not start')(x); } } }));
      if (e.status === 'running') actions.push(button({ label: 'Pause', size: 'sm', onClick: async (ev) => { try { await busy(ev.currentTarget, () => api.post(`${base}/insights/experiments/${e.id}/pause`)); toast({ title: 'Experiment paused. New calls use the published wording.' }); refresh(); } catch (x) { fail('Could not pause')(x); } } }));
      if (['running', 'paused'].includes(e.status)) actions.push(button({ label: 'Conclude', size: 'sm', onClick: () => conclude(e) }));
      if (e.status === 'concluded' && e.winner === 'challenger') actions.push(button({ label: 'Publish the new wording', kind: 'primary', size: 'sm', onClick: async (ev) => { if (!(await confirmDialog({ title: 'Publish the new wording?', message: 'It becomes the published version of this prompt for every call, not only for this experiment.', confirmLabel: 'Publish' }))) return; try { await busy(ev.currentTarget, () => api.post(`${base}/insights/experiments/${e.id}/promote`)); toast({ title: 'New wording published' }); refresh(); } catch (x) { fail('Could not publish')(x); } } }));
      if (e.status !== 'running') actions.push(button({ label: 'Delete', kind: 'ghost', size: 'sm', onClick: async () => { if (!(await confirmDialog({ title: 'Delete this experiment?', message: 'Its results are removed. Calls already made are not affected.', confirmLabel: 'Delete', danger: true }))) return; try { await api.del(`${base}/insights/experiments/${e.id}`); refresh(); } catch (x) { fail('Could not delete')(x); } } }));
    }
    return h('section', { class: 'card card-pad stack' },
      h('div', { class: 'row-wrap' }, h('h3', null, e.name), badge(e.status[0].toUpperCase() + e.status.slice(1), STATUS_KIND[e.status]), badge(`Prompt: ${e.slot}`, 'plain'), e.campaignName ? badge(e.campaignName, 'plain') : badge('All confirmation calls', 'plain'), e.winner ? badge(WINNER_LABEL[e.winner], 'ok') : null, h('span', { class: 'faint' }, e.startedAt ? `Started ${timeAgo(e.startedAt)}` : 'Not started')),
      e.stopReason === 'guardrail' && e.status === 'paused' ? banner('warn', 'Paused automatically: the new wording confirmed clearly fewer orders than the current one. Review before starting it again.') : null,
      h('div', { class: 'exp-arms' }, arm('Current wording', s.control, e, e.control), arm(`New wording (${e.splitPercent}% of calls)`, s.challenger, e, e.challenger)),
      h('div', { class: 'stack-sm' },
        h('p', null, VERDICT[s.verdict]),
        s.ready ? h('p', { class: 'muted' }, `Difference in confirmation rate: ${s.difference > 0 ? '+' : ''}${Math.round(s.difference * 1000) / 10} points (${Math.round(s.ciLow * 1000) / 10} to ${Math.round(s.ciHigh * 1000) / 10}), p value ${s.pValue}.`)
          : s.callsNeededPerArm ? h('p', { class: 'faint' }, `To notice a 5 point change from the current rate you would need about ${s.callsNeededPerArm} answered calls per wording.`) : null),
      actions.length ? h('div', { class: 'row-wrap' }, ...actions) : null);
  };

  async function conclude(e) {
    const winner = selectField({ label: 'Result', name: 'winner', value: e.stats.verdict === 'challenger_better' ? 'challenger' : 'none', options: [{ value: 'challenger', label: 'The new wording is better' }, { value: 'control', label: 'Keep the current wording' }, { value: 'none', label: 'Neither is clearly better' }] });
    const note = field({ label: 'Note (optional)', name: 'note', required: false, maxlength: 300 });
    const ready = e.stats.ready;
    const dlg = openModal({ title: `Conclude "${e.name}"`, description: ready ? 'Both wordings reached the planned number of answered calls.' : 'The planned number of answered calls has not been reached yet. Concluding now records your decision, not a proven result.', content: h('div', { class: 'stack' }, winner.el, note.el),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Conclude', kind: 'primary', onClick: async (ev) => { try { await busy(ev.currentTarget, () => api.post(`${base}/insights/experiments/${e.id}/conclude`, { winner: winner.select.value, ...(note.input.value ? { note: note.input.value } : {}) })); dlg.close(); toast({ title: 'Experiment concluded' }); refresh(); } catch (x) { fail('Could not conclude')(x); } } })] });
  }

  async function create() {
    const [lib, camps] = await Promise.all([api.get(`${base}/voice/prompts`), api.get(`${base}/campaigns`)]);
    const name = field({ label: 'Name', name: 'name', placeholder: 'Friendlier goodbye', maxlength: 80 });
    const slotSel = selectField({ label: 'Prompt to test', name: 'slot', value: lib.items[0].key, options: lib.items.map((i) => ({ value: i.key, label: i.label })), onChange: () => fill() });
    const control = selectField({ label: 'Current wording', name: 'control', options: [{ value: '', label: '-' }] }); const challenger = selectField({ label: 'New wording', name: 'challenger', options: [{ value: '', label: '-' }], hint: 'Write the new wording in Voice Studio first. It can stay a draft.' });
    const split = selectField({ label: 'Share of calls that hear the new wording', name: 'split', value: '50', options: ['10', '20', '30', '40', '50', '60', '70', '80', '90'].map((x) => ({ value: x, label: `${x}%` })) });
    const target = field({ label: 'Answered calls needed per wording', name: 'target', type: 'number', value: '200', inputmode: 'numeric', hint: 'More calls detect smaller differences. At least 30.' });
    const campaign = selectField({ label: 'Calls to include', name: 'campaign', value: '', options: [{ value: '', label: 'All confirmation calls' }, ...camps.items.filter((c) => c.environment === state.env).map((c) => ({ value: c.id, label: c.name }))] });
    const versionLabel = (v) => `Version ${v.version} (${v.status}): ${shorten(v.text)}`;
    function fill() {
      const slot = lib.items.find((i) => i.key === slotSel.select.value);
      control.select.replaceChildren(...slot.versions.map((v) => h('option', { value: v.id, selected: v.status === 'published' ? true : undefined }, versionLabel(v))));
      control.select.value = slot.published.id;
      const others = slot.versions.filter((v) => v.status !== 'published');
      challenger.select.replaceChildren(...(others.length ? others : [{ id: '', version: 0, status: '', text: 'No other version yet' }]).map((v) => h('option', { value: v.id }, v.id ? versionLabel(v) : v.text)));
    }
    fill();
    const dlg = openModal({ title: 'New experiment', description: 'Two wordings of one prompt are given to different calls at random. The platform never publishes anything by itself.', wide: true,
      content: h('div', { class: 'stack' }, name.el, slotSel.el, h('div', { class: 'grid grid-2' }, control.el, challenger.el), h('div', { class: 'grid grid-3' }, split.el, target.el, campaign.el)),
      actions: [button({ label: 'Cancel', onClick: () => dlg.close() }), button({ label: 'Create', kind: 'primary', onClick: async (ev) => {
        if (!challenger.select.value) { toast({ title: 'Choose a new wording', body: 'Create a second version of this prompt in Voice Studio first.', kind: 'bad' }); return; }
        try { await busy(ev.currentTarget, () => api.post(`${base}/insights/experiments`, { environment: state.env, name: name.input.value.trim(), slot: slotSel.select.value, controlScriptId: control.select.value, challengerScriptId: challenger.select.value, splitPercent: Number(split.select.value), targetPerArm: Number(target.input.value), ...(campaign.select.value ? { campaignId: campaign.select.value } : {}) })); dlg.close(); toast({ title: 'Experiment created. Start it when you are ready.' }); refresh(); } catch (x) { fail('Could not create')(x); } } })] });
  }

  const running = r.items.filter((e) => e.status === 'running').length;
  mount(root, h('div', { class: 'stack' },
    h('div', { class: 'row-wrap' }, h('div', { class: 'grow' }, h('h3', null, 'Voice script experiments'), h('p', { class: 'muted' }, 'Test two wordings of one prompt on real calls and see which one gets more confirmations. Only the fixed confirmation script can be tested; workflows are compared in Workflows, Analytics.')), canManage && button({ label: 'New experiment', kind: 'primary', iconName: 'plus', onClick: () => create().catch(fail('Could not open')) })),
    r.items.length === 0 ? h('div', { class: 'card' }, emptyState({ iconName: 'mic', title: 'No experiments yet', text: 'Create a second version of a prompt in Voice Studio, then start an experiment to see whether it confirms more orders.' })) : null,
    ...r.items.map(card),
    h('div', { class: 'grid grid-3' }, tile('Running now', running, 'At most 3 at once in one environment')),
    banner('info', 'The result is judged on the share of answered calls that end in a confirmation. Both wordings must reach the planned number of answered calls before a winner is shown. If the new wording is clearly worse after enough calls, the experiment pauses by itself.')));
}
