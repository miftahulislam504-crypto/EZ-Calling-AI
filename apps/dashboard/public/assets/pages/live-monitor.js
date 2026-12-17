import { h, mount, banner, badge, button, busy, confirmDialog, emptyState, errorState, field, openModal, pageHead, selectField, skeleton, tabs, toast } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime, timeAgo, titleCase } from '../lib/format.js';
import { callStatusBadge, meter, money, reasonText, seconds } from '../lib/voice-ui.js';
import { envBadge } from '../lib/integration-ui.js';
import { PROVIDER_HEALTH_KIND, PROVIDER_HEALTH_LABEL, agentStateBadge, clock } from '../lib/ops-ui.js';
import { failuresTab } from './monitor-failures.js';
import { incidentsTab, rulesTab } from './monitor-incidents.js';

const POLL_MS = 5000;

/**
 * Live Monitor (plan section 12.3): what is happening now, the failure queue, incidents and alert rules, and the controls to stop things.
 * The live tab uses server-sent events and falls back to polling every few seconds when the stream cannot be kept open.
 */
export async function liveMonitorPage(ctx, el, initialTab) {
  const active = ctx.active();
  const base = `/businesses/${active.businessId}`;
  const tz = active.timezone;
  const control = ctx.can('monitor.control');
  const state = { env: 'live', tab: ['live', 'failures', 'incidents', 'rules'].includes(initialTab) ? initialTab : 'live' };
  const body = h('div');
  const tabHolder = h('div');
  const items = [{ id: 'live', label: 'Live' }, { id: 'failures', label: 'Failure queue' }, { id: 'incidents', label: 'Incidents' }, { id: 'rules', label: 'Alert rules' }];
  const envSel = selectField({ label: 'Environment', name: 'env', small: true, value: state.env, options: [{ value: 'live', label: 'Live' }, { value: 'test', label: 'Test' }], onChange: (v) => { state.env = v; show(); } }).el;
  const live = { source: null, timer: null };
  const stop = () => { live.source?.close(); live.source = null; clearInterval(live.timer); live.timer = null; };
  const drawTabs = () => mount(tabHolder, tabs(items, state.tab, (id) => { state.tab = id; show(); }));
  drawTabs();
  mount(el, h('div', { class: 'stack' }, pageHead({ title: 'Live Monitor', description: 'Watch calls as they happen, deal with what failed, and stop things quickly when something is wrong. Phone numbers are masked, and recordings and transcripts are never shown here.', actions: envSel }), tabHolder, body));
  const fail = (title) => (e) => toast({ title, body: e.message, kind: 'bad' });
  const ctxTab = { ctx, base, tz, state, control, fail, show: () => show() };

  async function show() {
    stop();
    mount(body, h('div', { class: 'card card-pad' }, skeleton(5)));
    try {
      if (state.tab === 'live') await liveTab(body);
      else if (state.tab === 'failures') await failuresTab(ctxTab, body);
      else if (state.tab === 'incidents') await incidentsTab(ctxTab, body);
      else await rulesTab(ctxTab, body);
    } catch (e) { mount(body, errorState(e, show)); }
  }

  // ------------------------------------------------------------------ live tab
  async function liveTab(root) {
    const status = h('span', { class: 'status-pill' }, h('span', { class: 'dot dot-warn' }), h('span', { class: 'label' }, 'Connecting'));
    const setStatus = (kind, text) => mount(status, h('span', { class: `dot dot-${kind}` }), h('span', { class: 'label' }, text));
    const holder = h('div', { class: 'stack' });
    mount(root, h('div', { class: 'stack' }, h('div', { class: 'row-wrap' }, status, h('span', { class: 'faint' }, 'Updates by itself. You do not need to refresh.')), holder));
    let last = null;

    const draw = (s) => { last = s; mount(holder, snapshotView(s)); };
    const loadOnce = async () => { const s = await api.get(`${base}/monitor/live?environment=${state.env}`); if (body.isConnected) { setStatus('ok', `Updated ${new Date().toLocaleTimeString()}`); draw(s); } };
    const startPolling = () => {
      if (live.timer) return;
      setStatus('warn', 'Updating every 5 seconds');
      live.timer = setInterval(() => { if (!body.isConnected || state.tab !== 'live') { stop(); return; } loadOnce().catch(() => setStatus('bad', 'Connection lost')); }, POLL_MS);
    };
    await loadOnce();
    if (typeof window.EventSource === 'function') {
      const source = new EventSource(`/api/v1${base}/monitor/stream?environment=${state.env}`);
      live.source = source;
      source.addEventListener('snapshot', (e) => { if (!body.isConnected || state.tab !== 'live') { stop(); return; } setStatus('ok', 'Live'); draw(JSON.parse(e.data)); });
      source.addEventListener('closed', () => { stop(); setStatus('bad', 'Session ended. Sign in again.'); });
      source.onerror = () => { setStatus('warn', 'Reconnecting'); if (source.readyState === 2) { stop(); startPolling(); } };
    } else startPolling();

    // ---- the picture
    function snapshotView(s) {
      const tile = (label, value, note, tone) => h('div', { class: `card tile${tone ? ` tile-${tone}` : ''}` }, h('div', { class: 'label' }, label), h('div', { class: 'value num' }, value), note && h('div', { class: 'note' }, note));
      const a = s.attention; const q = s.queue; const ag = s.agents.counts;
      const banners = [];
      if (s.controls.emergencyStop.enabled) banners.push(banner('bad', h('strong', null, 'Global emergency stop is on. '), `No call starts in any workspace${s.controls.emergencyStop.reason ? `: ${s.controls.emergencyStop.reason}` : '.'} Only the platform administrator can turn it off.`));
      if (s.controls.paused) banners.push(banner('warn', h('strong', null, 'All calls of this workspace are paused. '), s.controls.pausedReason ? `Reason: ${s.controls.pausedReason}. ` : '', 'Waiting calls are held and will go out when you resume.'));
      const budget = s.spend.dailyBudgetMinor ? h('div', { class: 'stack-sm' }, meter(s.spend.usedShare, s.spend.usedShare >= 1 ? 'bad' : s.spend.usedShare >= 0.8 ? 'warn' : 'accent', 'Share of the daily budget used'), h('div', { class: 'faint' }, `${Math.round(s.spend.usedShare * 100)}% of ${money(s.spend.dailyBudgetMinor, s.spend.currency)}`)) : h('div', { class: 'faint' }, 'No daily budget set');

      const callRow = (c) => h('tr', null,
        h('td', null, h('div', { class: 'name' }, c.externalOrderId ?? '-'), h('div', { class: 'faint' }, c.phone)),
        h('td', null, c.campaignName ?? '-', c.purpose === 'test_call' && h('div', null, badge('Test call', 'info'))),
        h('td', null, callStatusBadge(c.status), h('div', { class: 'faint' }, c.step ? titleCase(c.step) : c.providerStatus ? titleCase(c.providerStatus) : '')),
        h('td', { class: 'num' }, `Attempt ${c.attemptNo}`),
        h('td', { class: 'num' }, h('div', null, clock(c.elapsedSeconds)), c.talkSeconds > 0 && h('div', { class: 'faint' }, `talking ${clock(c.talkSeconds)}`), c.long && badge('Long call', 'warn')),
        h('td', null, c.agent ? h('div', null, c.agent.name, h('div', null, agentStateBadge(c.agent.state))) : h('span', { class: 'faint' }, '-')));

      const activeCard = h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', null, 'Calls in progress'), envBadge(s.environment)),
        s.active.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Order'), h('th', null, 'Campaign'), h('th', null, 'Status'), h('th', null, 'Attempt'), h('th', null, 'Time'), h('th', null, 'Agent'))), h('tbody', null, ...s.active.map(callRow))))
          : emptyState({ iconName: 'phone', title: 'No calls in progress', text: q.depth > 0 ? `${q.depth} calls are waiting for their time.` : 'Calls appear here the moment they are dialed.' }));

      const heldReasons = Object.entries(q.held.byReason);
      const queueCard = h('section', { class: 'card card-pad stack' }, h('div', { class: 'row-wrap' }, h('h3', null, 'Queue'), control && button({ label: 'Cancel all waiting calls', size: 'sm', kind: 'danger', onClick: drain })),
        h('div', { class: 'kv-lines' }, ...[['Waiting for a first attempt', q.waiting], ['Waiting for a retry', q.retrying], ['Due now', q.dueNow], ['Overdue by more than 2 minutes', q.overdue]].map(([k, v]) => h('div', { class: 'kv-line' }, h('span', null, k), h('strong', { class: 'num' }, v)))),
        q.oldestDueAgeSeconds > 0 && h('p', { class: q.overdue ? 'error' : 'faint' }, `The oldest due call has waited ${seconds(q.oldestDueAgeSeconds)}.`),
        q.nextAt && h('p', { class: 'faint' }, `Next call due ${formatDateTime(q.nextAt, tz)}.`),
        heldReasons.length > 0 && h('div', { class: 'stack-sm' }, h('strong', null, 'Held back'), ...heldReasons.map(([reason, n]) => h('div', { class: 'kv-line' }, h('span', null, reasonText(reason)), h('span', { class: 'num' }, n)))));

      const providerCard = h('section', { class: 'card card-pad stack' }, h('h3', null, 'Voice providers'),
        s.providers.length ? h('div', { class: 'stack' }, ...s.providers.map((p) => h('div', { class: 'health-row' },
          h('div', null, h('div', { class: 'name' }, p.label), h('div', { class: 'faint' }, `${p.inUse} of ${p.concurrencyLimit} lines in use`), p.lastError && p.health !== 'healthy' && h('div', { class: 'faint' }, `Last error: ${p.lastError}`), p.circuitOpenUntil && h('div', { class: 'faint' }, `New calls wait until ${formatDateTime(p.circuitOpenUntil, tz)}`)),
          h('div', { class: 'row-wrap' }, badge(PROVIDER_HEALTH_LABEL[p.health], PROVIDER_HEALTH_KIND[p.health]), control && button({ label: p.status === 'active' ? 'Disable route' : 'Enable route', size: 'sm', onClick: () => toggleProvider(p) })))))
          : h('p', { class: 'muted' }, 'No provider account for this environment.'));

      const campaignCard = h('section', { class: 'card card-pad stack' }, h('h3', null, 'Campaigns'),
        s.controls.campaigns.length ? h('div', { class: 'stack' }, ...s.controls.campaigns.map((c) => h('div', { class: 'health-row' }, h('div', null, h('div', { class: 'name' }, c.name)), h('div', { class: 'row-wrap' }, badge(titleCase(c.status), c.status === 'active' ? 'ok' : c.status === 'paused' ? 'warn' : 'plain'), control && ['active', 'paused'].includes(c.status) && button({ label: c.status === 'active' ? 'Pause' : 'Resume', size: 'sm', onClick: () => toggleCampaign(c) })))))
          : h('p', { class: 'muted' }, 'No campaign for this environment.'));

      const agentsCard = h('section', { class: 'card card-pad stack' }, h('div', { class: 'row-wrap' }, h('h3', null, 'Agents'), h('a', { href: '#/agents' }, 'Manage')),
        s.agents.items.length ? h('div', { class: 'stack' }, ...s.agents.items.map((a) => h('div', { class: 'health-row' }, h('div', null, h('div', { class: 'name' }, a.name), h('div', { class: 'faint' }, `Since ${timeAgo(a.stateSince)}`)), h('div', { class: 'row-wrap' }, agentStateBadge(a.state), a.state !== 'OFFLINE' && !a.onSchedule && badge('Off schedule', 'warn')))))
          : h('p', { class: 'muted' }, 'No agents yet. Transfers go to the customer care number of the campaign.'));

      return h('div', { class: 'stack' }, ...banners,
        h('div', { class: 'grid grid-4' },
          tile('In progress', s.limits.activeCalls, `Limit ${s.limits.maxConcurrentCalls} at once`), tile('Waiting', q.depth, `${q.dueNow} due now`, q.overdue ? 'bad' : undefined),
          tile('Needs attention', a.total, a.total ? `${a.needsReview} to review, ${a.held} held, ${a.callbacksOverdue} callbacks late` : 'Nothing waiting', a.total ? 'warn' : undefined), tile('Open incidents', a.openIncidents, a.openIncidents ? 'See Incidents' : 'All clear', a.openIncidents ? 'bad' : undefined)),
        h('div', { class: 'grid grid-4' },
          tile('Agents available', ag.eligibleNow, `${ag.busy + ag.ringing} on a call, ${ag.wrapUp} in wrap-up`), tile('Spend today', money(s.spend.spentTodayMinor, s.spend.currency), undefined), h('div', { class: 'card tile span-2' }, h('div', { class: 'label' }, 'Daily budget'), budget),
        ),
        control && h('section', { class: 'card card-pad row-wrap' }, h('div', { class: 'grow' }, h('strong', null, s.controls.paused ? 'Calls are paused' : 'Emergency pause'), h('div', { class: 'faint' }, s.controls.paused ? 'Resume to let waiting calls go out.' : 'Stops every call of this workspace at once. Calls already in progress finish; waiting calls are held.')),
          s.controls.paused ? button({ label: 'Resume all calls', kind: 'primary', onClick: () => pause(false) }) : button({ label: 'Pause all calls', kind: 'danger-solid', onClick: () => pause(true) })),
        activeCard, h('div', { class: 'grid grid-2' }, queueCard, providerCard), h('div', { class: 'grid grid-2' }, campaignCard, agentsCard));
    }

    // ---- controls
    async function pause(paused) {
      if (!paused) { try { await api.post(`${base}/monitor/controls/pause`, { paused: false }); toast({ title: 'Calls resumed', kind: 'ok' }); loadOnce(); } catch (e) { fail('Could not resume')(e); } return; }
      const reason = field({ label: 'Reason', name: 'reason', required: false, maxlength: 200, placeholder: 'For example: courier strike, wrong prices sent' });
      const submit = button({ label: 'Pause all calls', kind: 'danger-solid', onClick: () => form.requestSubmit() });
      const form = h('form', { class: 'stack' }, reason.el);
      const dialog = openModal({ title: 'Pause all calls?', description: 'No new call will start in this workspace until you resume. Calls in progress are not cut off.', content: form, actions: [button({ label: 'Cancel', onClick: () => dialog.close() }), submit] });
      form.addEventListener('submit', async (e) => { e.preventDefault(); try { await busy(submit, () => api.post(`${base}/monitor/controls/pause`, { paused: true, reason: reason.input.value.trim() || undefined })); dialog.close(); toast({ title: 'All calls paused', kind: 'ok' }); loadOnce(); } catch (err) { reason.setError(err.message); } });
    }
    async function toggleProvider(p) {
      const disabling = p.status === 'active';
      if (disabling && !(await confirmDialog({ title: `Disable ${p.label}?`, message: 'No new call is sent through this route until you enable it again. If it is your only route, calls wait.', confirmLabel: 'Disable route', danger: true }))) return;
      try { await api.post(`${base}/monitor/controls/providers/${p.id}`, { paused: disabling }); toast({ title: disabling ? 'Route disabled' : 'Route enabled', kind: 'ok' }); loadOnce(); } catch (e) { fail('Could not change the route')(e); }
    }
    async function toggleCampaign(c) {
      const pausing = c.status === 'active';
      try { await api.post(`${base}/monitor/controls/campaigns/${c.id}`, { paused: pausing }); toast({ title: pausing ? 'Campaign paused' : 'Campaign resumed', kind: 'ok' }); loadOnce(); } catch (e) { fail('Could not change the campaign')(e); }
    }
    async function drain() {
      const preview = await api.post(`${base}/monitor/controls/drain`, { environment: state.env, dryRun: true }).catch(fail('Could not check the queue'));
      if (!preview) return;
      if (preview.count === 0) { toast({ title: 'Nothing is waiting', body: 'There are no waiting calls to cancel.', kind: 'info' }); return; }
      if (!(await confirmDialog({ title: `Cancel ${preview.count} waiting calls?`, message: `Every call that has not been dialed yet in the ${state.env} environment is cancelled. Calls in progress finish. This cannot be undone, but you can start a call again from an order.`, confirmLabel: `Cancel ${preview.count} calls`, danger: true }))) return;
      try { const done = await api.post(`${base}/monitor/controls/drain`, { environment: state.env, reason: 'Cancelled from the live monitor' }); toast({ title: `${done.count} calls cancelled`, kind: 'ok' }); loadOnce(); } catch (e) { fail('Could not cancel the calls')(e); }
    }
    void last;
  }

  await show();
}
