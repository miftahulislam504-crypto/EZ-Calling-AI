// Renders the platform Cluster screen in Node against the real API with the small DOM shim. Layout and colour still need the Playwright run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { installDom } from '../helpers/dom-shim.mjs';
import { startCluster, clientOn } from '../helpers/cluster-fixtures.mjs';

const dom = installDom();
globalThis.location = { origin: 'https://app.example.test' };
const assets = pathToFileURL(path.resolve('apps/dashboard/public/assets')).href;
const { clusterTab } = await import(`${assets}/pages/platform-cluster.js`);
const realFetch = globalThis.fetch;
function actAs(base, client) {
  globalThis.fetch = async (url, init = {}) => {
    if (/^https?:/.test(url)) return realFetch(url, init);
    const headers = { ...(init.headers ?? {}) };
    if (client.state.cookie) headers.cookie = client.state.cookie;
    return realFetch(`${base}${url}`, { ...init, headers });
  };
}
const wait = (ms = 80) => new Promise((r) => setTimeout(r, ms));

test('the Cluster tab draws the instances, the shared parts and what needs attention', async () => {
  const cluster = await startCluster({ instances: 2 });
  try {
    const [a, b] = cluster.nodes;
    const root = a.client();
    await root.register('admin@platform.test', 'Platform Admin');
    actAs(a.base, root);
    dom.reset();
    const body = document.createElement('div'); body.__root = true;
    await clusterTab({}, body, () => {});
    await wait();
    const shown = dom.text(body);
    for (const w of ['Instances and workers', 'api-1', 'api-2', '(answering you)', 'API and workers', 'Running', 'API instances', '2 of 2', 'Shared parts', 'Database', 'Job queue', 'Settings in force', 'No limit']) assert.ok(shown.includes(w), `missing: ${w}`);
    assert.ok(shown.includes('the shared state driver is the in-process one'), 'the warning about unshared state is shown');
    assert.ok(!shown.includes('Something went wrong'));
    await b.app.drain();
    actAs(a.base, clientOn(a, root));
    const again = document.createElement('div'); again.__root = true;
    await clusterTab({}, again, () => {}); await wait();
    assert.ok(dom.text(again).includes('Draining'));
  } finally { await cluster.close(); }
});

test('the platform page offers the Cluster tab', () => {
  // platform.js imports the shared contracts from a URL only the dashboard server provides, so its wiring is checked in the source.
  // Who may open the data is enforced by the server (platform.cluster.read, tested in cluster.test.mjs).
  const src = fs.readFileSync('apps/dashboard/public/assets/pages/platform.js', 'utf8');
  assert.match(src, /\{ id: 'cluster', label: 'Cluster' \}/);
  assert.match(src, /cluster: clusterTab/);
});
