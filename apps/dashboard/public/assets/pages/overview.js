import { h, icon, badge, banner, pageHead, skeleton, mount, button } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { navigate } from '../lib/router.js';
import { ROLE_LABELS } from '/shared/contracts/index.mjs';
import { formatDateTime } from '../lib/format.js';
import { MODULES } from './modules.js';
import { setupChecklistCard } from '../lib/setup-ui.js';

const STATUS_TEXT = { ok: 'All systems operational', degraded: 'Partially degraded', down: 'Service disruption' };

export async function overviewPage(ctx, el) {
  mount(el, skeleton(4));
  const s = ctx.state.session;
  const active = ctx.active();
  const [status, business, members, verify, integration] = await Promise.all([
    api.get('/system/status').catch(() => null),
    api.get(`/businesses/${active.businessId}`).then((r) => r.business).catch(() => active),
    ctx.can('members.read') ? api.get(`/businesses/${active.businessId}/members`).then((r) => r.items).catch(() => null) : null,
    ctx.can('audit.verify') ? api.get(`/businesses/${active.businessId}/audit-logs/verify`).catch(() => null) : null,
    ctx.can('integrations.read') ? api.get(`/businesses/${active.businessId}/integrations/health`).catch(() => null) : null,
  ]);
  const voice = ctx.can('calls.read') ? await (async () => {
    const live = await api.get(`/businesses/${active.businessId}/calls/overview?environment=live`).catch(() => null);
    if (live && (live.providers.total > 0 || live.today.created > 0 || live.scheduled > 0)) return live;
    return api.get(`/businesses/${active.businessId}/calls/overview?environment=test`).catch(() => live);
  })() : null;
  const extras = voice ? await api.get(`/businesses/${active.businessId}/monitor/overview?environment=${voice.environment}`).catch(() => null) : null;
  const connected = integration ? integration.checks.find((c) => c.id === 'keys')?.status === 'ok' && integration.checks.find((c) => c.id === 'endpoints')?.status !== 'idle' : false;
  const memberCount = members?.length;
  const first = s.user.name.split(' ')[0];
  const setup = await setupChecklistCard(ctx);

  const checklist = [
    { done: true, t: 'Create your workspace', d: `${business.name} is ready.` },
    { done: s.mfa.enabled, t: 'Turn on two-step verification', d: s.mfa.enabled ? 'Your sign-in is protected.' : 'Protect owner and admin access.', action: !s.mfa.enabled && button({ label: 'Set up', size: 'sm', onClick: () => navigate('/settings/security') }) },
    { done: memberCount > 1, t: 'Invite your team', d: memberCount > 1 ? `${memberCount} people have access.` : 'Add admins, supervisors and agents.', action: memberCount <= 1 && ctx.can('members.manage') && button({ label: 'Add member', size: 'sm', onClick: () => navigate('/team') }) },
    { done: connected, t: 'Connect your website', d: connected ? 'Your website has an API key and a webhook endpoint.' : 'Register your website, issue an API key and add a webhook endpoint.', action: !connected && ctx.can('integrations.read') && button({ label: 'Open Integrations', size: 'sm', onClick: () => navigate('/integrations') }) },
    { done: (voice?.providers.active ?? 0) > 0, t: 'Connect a voice provider', d: (voice?.providers.active ?? 0) > 0 ? 'A voice provider account is active.' : 'Add a sandbox account to test, and a live provider after the real-network test.', action: (voice?.providers.active ?? 0) === 0 && ctx.can('integrations.read') && button({ label: 'Add provider', size: 'sm', onClick: () => navigate('/integrations/voice') }) },
    { done: Boolean(voice) && voice.today.created + voice.scheduled + voice.retryQueue + voice.inProgress > 0, t: 'Activate the confirmation campaign and place a test call', d: 'Campaigns shows what is missing before a campaign can be activated.', action: ctx.can('campaigns.read') && button({ label: 'Open campaigns', size: 'sm', onClick: () => navigate('/campaigns') }) },
  ];

  const tile = (label, iconName, value, note, kind) => h('div', { class: 'card tile' }, h('div', { class: 'label' }, icon(iconName, { size: 16 }), label), h('div', { class: 'value' }, value), note && h('div', { class: 'note' }, note), kind && badge(kind[0], kind[1]));
  const money = (minor) => `BDT ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const voiceSection = voice && h('section', { class: 'stack', 'data-testid': 'voice-overview' },
    voice.emergencyStop && banner('bad', h('strong', null, 'Platform emergency stop is on. '), 'No call starts in any workspace until it is turned off.'),
    voice.paused && banner('warn', h('strong', null, 'Calls are paused for this workspace. '), 'Waiting calls start again when you resume them in Customers and contact policy.'),
    voice.providers.circuitOpen > 0 && banner('warn', h('strong', null, 'A voice provider is being rested. '), 'Repeated failures paused it for a short time. Calls wait without using attempts and continue when it recovers.'),
    h('div', { class: 'row-wrap' }, h('h3', null, 'Confirmation calls today'), h('span', { class: `badge badge-${voice.environment === 'live' ? 'accent' : 'info'}` }, voice.environment === 'live' ? 'Live' : 'Test')),
    h('div', { class: 'grid grid-4' },
      tile('Waiting', 'clock', voice.scheduled, `${voice.retryQueue} waiting to retry`), tile('In progress', 'phone', voice.inProgress, 'On the line or ringing'),
      tile('Confirmed today', 'check', voice.today.confirmed, `${voice.today.cancellationRequests} cancellation requests, ${voice.today.agentTransfers} to customer care`),
      tile('Needs attention', 'alert', voice.needsReview + voice.openCallbacks, `${voice.needsReview} to review, ${voice.openCallbacks} callbacks open`, voice.needsReview + voice.openCallbacks > 0 ? ['Open', 'warn'] : undefined)),
    extras && h('div', { class: 'grid grid-4', 'data-testid': 'ops-overview' },
      tile('Received today', 'inbox', `${extras.receivedToday.orders} orders`, `${extras.receivedToday.events} events from your website`), tile('Answered today', 'phone', extras.answeredToday, `${extras.minutesToday} minutes, ${money(extras.estimatedCostTodayMinor)} estimated`),
      tile('Workflow success', 'check', extras.workflowSuccess.rate === null ? '-' : `${Math.round(extras.workflowSuccess.rate * 1000) / 10}%`, `${extras.workflowSuccess.decided} of ${extras.workflowSuccess.finished} finished calls reached a decision (7 days)`),
      tile('Providers and team', 'headset', `${extras.providerHealth.healthy} of ${extras.providerHealth.total} providers healthy`, `${extras.agents.eligibleNow} agents available`, extras.openIncidents > 0 ? [`${extras.openIncidents} open incidents`, 'bad'] : undefined)),
    voice.dailyBudgetMinor !== null && h('p', { class: 'muted' }, `Spent today ${money(voice.spentTodayMinor)} of a ${money(voice.dailyBudgetMinor)} daily budget.`));
  mount(el, h('div', { class: 'stack' },
    h('section', { class: 'hero' },
      h('h2', null, `Welcome, ${first}`),
      h('p', null, `You are working in ${business.name} as ${ROLE_LABELS[active.role]}. Everything you change here is recorded in the audit log.`)),
    setup,
    h('div', { class: 'grid grid-4' },
      tile('Platform', 'pulse', status ? STATUS_TEXT[status.status] : 'Unknown', status ? `Version ${status.version}, ${status.environment}` : 'Status is unavailable right now.', status ? [status.status === 'ok' ? 'Healthy' : 'Attention', status.status === 'ok' ? 'ok' : 'warn'] : null),
      tile('Team', 'users', memberCount ?? '-', memberCount === undefined || members === null ? 'You do not have access to the member list.' : memberCount === 1 ? 'Only you so far.' : 'people with access'),
      tile('Two-step verification', 'shield', s.mfa.enabled ? 'On' : 'Off', s.mfa.enabled ? `${s.mfa.recoveryCodesRemaining} recovery codes left` : 'Recommended for everyone, required for owners and admins.'),
      tile('Audit trail', 'lock', verify ? (verify.valid ? 'Verified' : 'Check needed') : 'Restricted', verify ? `${verify.checked} ${verify.checked === 1 ? 'entry' : 'entries'} checked, none altered` : 'Visible to owners and admins.', verify && !verify.valid ? ['Chain broken', 'bad'] : null)),
    voiceSection,
    h('div', { class: 'grid grid-2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Getting started'), h('p', null, 'The steps to a first automated call.'))),
        h('div', { class: 'card-body' }, h('ul', { class: 'check-list' }, ...checklist.map((c) => h('li', { class: `check-item ${c.done ? 'done' : ''}` }, h('span', { class: 'tick' }, icon('check', { size: 14 })), h('div', null, h('div', { class: 't' }, c.t), h('div', { class: 'd' }, c.d)), h('div', { class: 'spacer' }), c.action || null))))),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'Your workspace'), h('p', null, 'Settings that shape how calls are scheduled.'))),
        h('div', { class: 'card-body' }, h('dl', { class: 'kv' },
          h('dt', null, 'Name'), h('dd', null, business.name),
          h('dt', null, 'Timezone'), h('dd', null, business.timezone),
          h('dt', null, 'Voice language'), h('dd', null, business.locale),
          h('dt', null, 'Status'), h('dd', null, badge(business.status === 'active' ? 'Active' : 'Suspended', business.status === 'active' ? 'ok' : 'bad')),
          h('dt', null, 'Created'), h('dd', null, formatDateTime(business.createdAt, business.timezone)))))),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', null, h('h3', null, 'What is coming'), h('p', null, 'Voice automation areas become available phase by phase.'))),
      h('div', { class: 'card-body grid grid-3' }, ...Object.entries(MODULES).filter(([id]) => ['live-monitor', 'agents', 'workflows'].includes(id)).map(([id, m]) => h('a', { class: 'feature', href: `#/${id}` }, h('div', { class: 'f-icon' }, icon(m.icon, { size: 18 })), h('div', null, h('h4', null, m.title), h('p', null, m.phase))))))));
}
