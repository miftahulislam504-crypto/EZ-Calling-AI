import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createDashboardServer, resolveInside } from '../../apps/dashboard/server.mjs';
import { createApp } from '../../apps/api/src/app.mjs';
import { loadConfig } from '../../packages/config/src/index.mjs';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? jsFiles(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
}

test('every dashboard module parses (catches syntax errors without needing a browser)', () => {
  const files = jsFiles('apps/dashboard/public');
  assert.ok(files.length >= 15);
  for (const file of files) assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }), file);
});

test('the HTML shell loads only same-origin resources and has no inline script or style', () => {
  const html = fs.readFileSync('apps/dashboard/public/index.html', 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  assert.doesNotMatch(html, /https?:\/\//);
  assert.match(html, /<html lang="en"/);
  assert.match(html, /class="skip-link"/);
});

test('static files, SPA fallback, shared contracts and security headers', async () => {
  const server = createDashboardServer({ apiBaseUrl: 'http://127.0.0.1:9' });
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}`;
  try {
    const index = await fetch(`${base}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    const csp = index.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /unsafe-/);
    assert.equal(index.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(index.headers.get('x-frame-options'), 'DENY');
    const spa = await fetch(`${base}/settings/security`);
    assert.equal(spa.status, 200); // extension-less paths fall back to the app
    assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
    const css = await fetch(`${base}/assets/styles.css`);
    assert.match(css.headers.get('content-type'), /text\/css/);
    const etag = css.headers.get('etag');
    assert.equal((await fetch(`${base}/assets/styles.css`, { headers: { 'if-none-match': etag } })).status, 304);
    const contracts = await fetch(`${base}/shared/contracts/permissions.mjs`);
    assert.equal(contracts.status, 200);
    assert.match(await contracts.text(), /NAVIGATION/);
    assert.equal((await fetch(`${base}/assets/app.js`, { method: 'POST' })).status, 405);
  } finally { server.close(); }
});

test('path traversal and null bytes are refused', async () => {
  assert.equal(resolveInside('/srv/app/public', '/../secret'), null);
  assert.equal(resolveInside('/srv/app/public', '/%2e%2e/secret'), null);
  assert.equal(resolveInside('/srv/app/public', '/a%00b'), null);
  assert.equal(resolveInside('/srv/app/public', '/%E0%A4%A'), null);
  assert.equal(resolveInside('/srv/app/public', '/assets/app.js'), path.join('/srv/app/public', 'assets', 'app.js'));
  const server = createDashboardServer({ apiBaseUrl: 'http://127.0.0.1:9' });
  const port = await listen(server);
  try {
    const raw = await new Promise((resolve) => {
      const req = http.request({ port, host: '127.0.0.1', path: '/..%2f..%2fpackage.json' }, (res) => { res.resume(); resolve(res.statusCode); });
      req.end();
    });
    assert.equal(raw, 400);
    const shared = await fetch(`http://127.0.0.1:${port}/shared/contracts/..%2f..%2f..%2fpackage.json`);
    assert.notEqual(shared.status, 200);
  } finally { server.close(); }
});

test('the proxy forwards API calls and cookies, hides upstream failures behind a clean 502', async () => {
  const config = loadConfig({ APP_ENV: 'test', PASSWORD_SCRYPT_N: '1024', REGISTRATION_MODE: 'open' });
  const app = await createApp(config);
  const { port: apiPort } = await app.listen(0);
  const server = createDashboardServer({ apiBaseUrl: `http://127.0.0.1:${apiPort}` });
  const port = await listen(server);
  const base = `http://127.0.0.1:${port}`;
  try {
    const cfg = await (await fetch(`${base}/api/v1/auth/config`)).json();
    assert.equal(cfg.registration, 'bootstrap');
    assert.equal((await fetch(`${base}/health/ready`)).status, 200);
    const reg = await fetch(`${base}/api/v1/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email: 'proxy@example.com', name: 'Proxy User', password: 'correct-horse-battery-staple' }) });
    assert.equal(reg.status, 201);
    assert.match(reg.headers.get('set-cookie'), /va_session=/);
    const metrics = await fetch(`${base}/metrics`); // never proxied: the dashboard answers with the app shell, not metrics
    assert.match(metrics.headers.get('content-type'), /text\/html/);
    assert.doesNotMatch(await metrics.text(), /http_requests_total/);
  } finally { server.close(); await app.close(); }

  const dead = createDashboardServer({ apiBaseUrl: 'http://127.0.0.1:9' });
  const deadPort = await listen(dead);
  try {
    const r = await fetch(`http://127.0.0.1:${deadPort}/api/v1/auth/config`);
    assert.equal(r.status, 502);
    assert.equal((await r.json()).error.code, 'SERVICE_UNAVAILABLE');
  } finally { dead.close(); }
});
