// Dashboard server: serves the static single-page app, shares the contracts package with the browser,
// and proxies /api and /health to the API so the browser only ever talks to one origin (cookies, CSRF and CSP stay simple).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, 'public');
const CONTRACTS_DIR = path.join(here, '..', '..', 'packages', 'contracts', 'src');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon' };

const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function securityHeaders(secure) {
  return {
    'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin',
    ...(secure ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}),
  };
}

/** Resolve a URL path inside `root`, refusing traversal. */
export function resolveInside(root, urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const full = path.resolve(root, `.${decoded}`);
  return full === root || full.startsWith(`${root}${path.sep}`) ? full : null;
}

export function createDashboardServer({ apiBaseUrl = 'http://127.0.0.1:4000', secure = false, trustProxy = false } = {}) {
  const api = new URL(apiBaseUrl);
  const headers = securityHeaders(secure);

  function serveFile(req, res, file) {
    fs.stat(file, (err, stat) => {
      if (err || !stat.isFile()) return notFoundOrIndex(req, res);
      const etag = `W/"${stat.size.toString(16)}-${Math.round(stat.mtimeMs).toString(16)}"`;
      const base = { ...headers, 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', etag };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, base); return res.end(); }
      res.writeHead(200, { ...base, 'content-length': stat.size });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  function notFoundOrIndex(req, res) {
    // Single-page app fallback for extension-less paths; real misses on assets are 404.
    if (!path.extname(new URL(req.url, 'http://x').pathname)) return serveFile(req, res, path.join(PUBLIC_DIR, 'index.html'));
    res.writeHead(404, { ...headers, 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  function proxy(req, res) {
    const client = req.socket.remoteAddress ?? '';
    const forwarded = trustProxy && req.headers['x-forwarded-for'] ? `${req.headers['x-forwarded-for']}, ${client}` : client;
    const upstream = http.request({
      hostname: api.hostname, port: api.port, path: req.url, method: req.method,
      headers: { ...req.headers, host: api.host, 'x-forwarded-for': forwarded, 'x-forwarded-proto': secure ? 'https' : 'http' },
      timeout: 20_000,
    }, (up) => { res.writeHead(up.statusCode ?? 502, up.headers); up.pipe(res); });
    res.on('close', () => upstream.destroy()); // a browser that leaves (a live monitor stream, for example) must not keep the upstream request open
    upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
    upstream.on('error', () => {
      if (res.headersSent) return res.end();
      res.writeHead(502, { ...headers, 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'The API is not reachable right now.', correlationId: 'dashboard-proxy' } }));
    });
    req.pipe(upstream);
  }

  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://x');
    if (pathname.startsWith('/api/') || pathname === '/health/live' || pathname === '/health/ready') return proxy(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { ...headers, allow: 'GET, HEAD' }); return res.end(); }
    if (pathname.startsWith('/shared/contracts/')) {
      const file = resolveInside(CONTRACTS_DIR, pathname.slice('/shared/contracts'.length));
      return file ? serveFile(req, res, file) : (res.writeHead(400, headers), res.end());
    }
    const file = resolveInside(PUBLIC_DIR, pathname === '/' ? '/index.html' : pathname);
    if (!file) { res.writeHead(400, headers); return res.end(); }
    return serveFile(req, res, file);
  });
  server.keepAliveTimeout = 5000;
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.DASHBOARD_PORT ?? 3000);
  const secure = (process.env.PUBLIC_URL ?? '').startsWith('https://');
  const server = createDashboardServer({ apiBaseUrl: process.env.API_BASE_URL ?? 'http://127.0.0.1:4000', secure, trustProxy: process.env.TRUST_PROXY === 'true' });
  server.listen(port, process.env.DASHBOARD_HOST ?? '127.0.0.1', () => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'info', msg: 'dashboard listening', port })}\n`));
  const stop = () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
