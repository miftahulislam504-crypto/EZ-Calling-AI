import { h, badge, banner, button, mount } from '../lib/ui.js';
import { api } from '../lib/api.js';
import { formatDateTime, timeAgo } from '../lib/format.js';
import { kvList } from '../lib/integration-ui.js';
import { table, td, tile } from '../lib/insights-ui.js';

const LEVEL = { critical: 'bad', warning: 'warn', info: 'info' };
const LEVEL_LABEL = { critical: 'Act now', warning: 'Check', info: 'For your information' };
const ROLE_LABEL = { api: 'API', 'api+workers': 'API and workers' };
const roleLabel = (role) => ROLE_LABEL[role] ?? `Worker (${String(role).replace(/^worker:/, '').replace(/\+/g, ', ')})`;
const COMPONENT_LABEL = { store: 'Database', queue: 'Job queue', storage: 'Audio and files', coordination: 'Shared state (limits, lockouts, locks)' };

/** Running instances, shared state and queue: what an operator looks at first during a rollout or an incident. */
export async function clusterTab(ctx, body, reload) {
  const d = await api.get('/admin/cluster');
  const apiCount = d.instances.filter((i) => i.role.startsWith('api')).length;
  const state = d.coordination.degraded ? ['Degraded', 'bad'] : d.coordination.shared ? ['Shared', 'ok'] : ['This process only', 'warn'];

  mount(body, h('div', { class: 'stack' },
    ...d.attention.map((a) => banner(LEVEL[a.level], h('strong', null, `${LEVEL_LABEL[a.level]}: `), a.message)),
    d.attention.length === 0 && banner('ok', 'Nothing needs attention.'),
    h('div', { class: 'grid grid-4' },
      tile('API instances', `${apiCount} of ${d.expectedApiInstances}`, 'reporting, of those expected'),
      tile('Versions running', d.versions.join(', ') || '-', d.versions.length > 1 ? 'mixed during a rollout' : 'all the same'),
      tile('Jobs waiting', d.queue.waiting, `${d.queue.delayed} scheduled for later, ${d.queue.dead} failed`),
      tile('Shared state', state[0], `${d.coordination.driver} driver`, state[1] === 'ok' ? undefined : state[1])),
    h('section', { class: 'card', 'data-testid': 'cluster-instances' },
      h('div', { class: 'card-head' }, h('h3', null, 'Instances and workers'), h('div', { class: 'spacer' }), button({ label: 'Refresh', size: 'sm', onClick: () => reload() })),
      table(['Name', 'Runs', 'Version', 'State', 'Requests now', 'Last report', 'Started'], d.instances.map((i) => h('tr', null,
        h('td', null, h('strong', { class: 'mono' }, i.id), i.isThisInstance && h('span', { class: 'faint' }, ' (answering you)'), h('div', { class: 'sub muted' }, `${i.host ?? ''}${i.pid ? `, process ${i.pid}` : ''}`)),
        td(roleLabel(i.role)), td(i.version),
        h('td', null, badge(i.draining ? 'Draining' : 'Running', i.draining ? 'warn' : 'ok')),
        td(i.inflight, true), td(timeAgo(i.lastSeenAt)), td(formatDateTime(i.startedAt)))), { empty: 'No process has reported yet.' })),
    h('div', { class: 'grid grid-2' },
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Shared parts')), h('div', { class: 'card-body' },
        kvList(Object.entries(d.components).map(([name, c]) => [COMPONENT_LABEL[name] ?? name, badge(c.status === 'ok' ? 'Working' : 'Not reachable', c.status === 'ok' ? 'ok' : 'bad')])))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', null, 'Settings in force')), h('div', { class: 'card-body' },
        kvList([
          ['Database', d.store.driver], ['Job queue', d.queue.driver],
          ['Requests at once per instance', d.limits.maxInFlight === 0 ? 'No limit' : String(d.limits.maxInFlight)],
          ['Wait before closing on shutdown', `${d.limits.drainDelayMs / 1000} seconds`],
          ['Instances report every', `${d.limits.heartbeatMs / 1000} seconds`],
          ['Requests counted locally while degraded', String(d.coordination.fallbackCalls ?? 0)],
        ])))),
    h('p', { class: 'faint' }, `As of ${formatDateTime(d.generatedAt)}. Rolling updates, failover and recovery steps are in the runbook.`)));
}
