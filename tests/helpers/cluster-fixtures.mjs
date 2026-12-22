// Phase 8 part 5 fixtures: several API instances in one test process that share one database, one queue, one object store and one clock,
// the way instances behind a load balancer share PostgreSQL, Redis and S3. The queue hands each job to one instance at a time, like competing consumers.
import { createManualClock } from '../../apps/api/src/common/clock.mjs';
import { createApp } from '../../apps/api/src/app.mjs';
import { createDatabase } from '../../apps/api/src/storage/memory-database.mjs';
import { createMemoryQueue, createMemoryObjectStore, createMemoryCoordinator } from '../../apps/api/src/common/platform.mjs';
import { loadConfig } from '../../packages/config/src/index.mjs';
import { createClient } from './test-app.mjs';
import { integrationApi, sampleEvent, sampleOrder, settle } from './integration-fixtures.mjs';

/** One queue shared by all instances. Every job goes to one registered consumer, taken in turn; a closed instance stops getting jobs. */
export function createSharedQueue(clock) {
  const base = createMemoryQueue({ clock: { now: () => clock.nowMs() } });
  const consumers = new Map(); // job name -> Map(owner -> fn)
  const turn = new Map();
  const registered = new Set();
  const handled = {};
  const forInstance = (owner) => ({
    ...base,
    process(name, fn, options) {
      if (!consumers.has(name)) consumers.set(name, new Map());
      consumers.get(name).set(owner, fn);
      if (registered.has(name)) return;
      registered.add(name);
      base.process(name, (job) => {
        const alive = [...consumers.get(name)];
        if (alive.length === 0) throw new Error(`no instance is consuming ${name}`);
        const n = turn.get(name) ?? 0; turn.set(name, n + 1);
        const [who, fn2] = alive[n % alive.length];
        handled[who] = (handled[who] ?? 0) + 1;
        return fn2(job);
      }, options);
    },
    async close() { for (const m of consumers.values()) m.delete(owner); },
  });
  return { base, forInstance, handled };
}

/**
 * @param {{ instances?: number, env?: Record<string, string>, redis?: { url: string } | null, boot?: 'together' | 'one by one' }} [options]
 * With `redis`, every instance builds its own Redis coordinator from the configuration and the counters are shared through the server.
 * Without it, one in-process coordinator is shared (which is only possible in a test).
 */
export async function startCluster({ instances = 2, env = {}, redis = null, boot = 'together', clock = createManualClock(), sharedCoordinator = undefined } = {}) {
  const db = createDatabase({ driver: 'memory' });
  const queue = createSharedQueue(clock);
  const objectStore = createMemoryObjectStore();
  const coordinator = redis ? undefined : (sharedCoordinator ?? createMemoryCoordinator({ clock }));
  const make = async (i) => {
    const id = `api-${i + 1}`;
    const config = loadConfig({
      APP_ENV: 'test', APP_SECRET_KEY: Buffer.alloc(32, 11).toString('base64'), PASSWORD_SCRYPT_N: '1024', REGISTRATION_MODE: 'open', RATE_LIMIT_AUTH_PER_MINUTE: '10000', RATE_LIMIT_PER_MINUTE: '100000', REQUIRE_MFA_FOR_PRIVILEGED: 'false',
      SESSION_IDLE_MINUTES: '20000', PROVIDER_TIMEOUT_MS: '1000', CALL_RECONCILE_AFTER_SECONDS: '0', CALL_RECONCILE_MAX_CHECKS: '3',
      CLUSTER_INSTANCES: String(instances), INSTANCE_ID: id, ...(redis ? { COORDINATION_DRIVER: 'redis', REDIS_URL: redis.url, COORDINATION_TIMEOUT_MS: '200', COORDINATION_PROBE_MS: '1000' } : {}), ...env,
    });
    const app = await createApp(config, { clock, db, queue: queue.forInstance(id), objectStore, ...(coordinator ? { coordinator } : {}) });
    const { port } = await app.listen(0);
    const base = `http://127.0.0.1:${port}`;
    return { id, app, base, config, clock, services: app.core.services, client: (headers) => createClient(base, app, headers), close: () => app.close() };
  };
  const nodes = [];
  // a start that fails part of the way closes what did start, so a failing test never leaves servers open
  const started = boot === 'together' ? await Promise.allSettled(Array.from({ length: instances }, (_, i) => make(i))) : [];
  if (boot === 'together') {
    nodes.push(...started.filter((r) => r.status === 'fulfilled').map((r) => r.value));
    const failed = started.find((r) => r.status === 'rejected');
    if (failed) { for (const n of nodes) await n.close(); throw failed.reason; }
  } else {
    try { for (let i = 0; i < instances; i += 1) nodes.push(await make(i)); } catch (error) { for (const n of nodes) await n.close(); throw error; }
  }
  return { clock, db, queue, coordinator, nodes, close: async () => { for (const n of nodes) await n.close(); } };
}

/** The same session on another instance: the cookie and CSRF token of `client` are copied into a client for `node`. */
export function clientOn(node, from) {
  const c = node.client();
  Object.assign(c.state, from.state);
  return c;
}

const phone = (i) => `+88017${String(i * 10 + 1).padStart(8, '0')}`; // last digit 1: the sandbox customer presses 1

/** A workspace with a sandbox provider and an active test-environment confirmation campaign, created through instance 1, used through every instance. */
export async function setupClusterWorkspace(cluster) {
  const [a] = cluster.nodes;
  const owner = a.client();
  await owner.register('owner@acme.test', 'Owner');
  const created = await owner.post('/businesses', { name: 'Acme Store' });
  const businessId = created.json.business.id;
  await owner.refresh();
  const website = await owner.post(`/businesses/${businessId}/websites`, { name: 'Main store', kind: 'website' });
  const key = await owner.post(`/businesses/${businessId}/api-keys`, { websiteId: website.json.website.id, name: 'Backend', environment: 'test' });
  const account = await owner.post(`/businesses/${businessId}/provider-accounts`, { environment: 'test', provider: 'sandbox', label: 'Sandbox line', callerId: '+8809600000000' });
  // each instance has its own simulated provider; a real provider would be one service all of them talk to
  const sandbox = (node) => node.services.providers.adapterFor(node.services.providers.getById(account.json.account.id)).sandbox;
  const list = await owner.get(`/businesses/${businessId}/campaigns`);
  const campaign = list.json.items.find((c) => c.environment === 'test');
  await owner.patch(`/businesses/${businessId}/campaigns/${campaign.id}`, { transferNumber: '+8801999000111' });
  const on = await owner.post(`/businesses/${businessId}/campaigns/${campaign.id}/status`, { status: 'active' });
  if (on.status !== 200) throw new Error(`campaign was not activated: ${on.status}`);
  const apis = cluster.nodes.map((n) => integrationApi(n, key.json.secret));
  const rows = (name, pred = () => true) => cluster.db.table(name).find((r) => r.business_id === businessId && pred(r));
  const place = (api, n, overrides = {}) => api.post('/events', sampleEvent('order.created', sampleOrder({ order_id: `ORD-${30000 + n}`, customer: { name: `Customer ${n}`, phone: phone(n), language: 'bn' }, ...overrides }),
    { event_id: `evt_cluster_${n}`, occurred_at: new Date(cluster.clock.nowMs() - 30_000).toISOString() }));
  /** Every instance runs its scheduler and the shared queue runs what is due, as the real processes would at the same time. */
  const drive = async (rounds = 6) => {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.all(cluster.nodes.map((n) => n.services.calls.tick()));
      await cluster.queue.base.idle();
      for (const n of cluster.nodes) await sandbox(n).idle();
      await Promise.all(cluster.nodes.map((n) => settle(n)));
    }
  };
  const advance = async (minutes) => { cluster.clock.advance(minutes * 60_000); await drive(); };
  return { owner, businessId, apis, rows, place, drive, advance, sandbox, apiKey: key.json.secret };
}
