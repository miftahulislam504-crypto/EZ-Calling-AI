import { createManualClock } from '../../apps/api/src/common/clock.mjs';
import { createApp } from '../../apps/api/src/app.mjs';
import { loadConfig } from '../../packages/config/src/index.mjs';
import { totp } from '../../packages/security/src/index.mjs';

export const PASSWORD = 'correct-horse-battery-staple';

/** Start an API instance on an ephemeral port with fast password hashing and a controllable clock. */
export async function startTestApp({ env = {}, manualClock = true, logSink } = {}) {
  const clock = manualClock ? createManualClock() : undefined;
  const config = loadConfig({
    APP_ENV: 'test', PASSWORD_SCRYPT_N: '1024', REGISTRATION_MODE: 'open', RATE_LIMIT_AUTH_PER_MINUTE: '10000', RATE_LIMIT_PER_MINUTE: '100000',
    ...env,
  });
  const lines = [];
  const logger = logSink ? undefined : undefined;
  const app = await createApp(config, { clock, ...(logger ? { logger } : {}) });
  const { port } = await app.listen(0);
  const base = `http://127.0.0.1:${port}`;
  return { app, base, clock: app.core.clock, config, lines, services: app.core.services, close: () => app.close(), client: (headers) => createClient(base, app, headers) };
}

/** HTTP client with a cookie jar and automatic CSRF header, like the dashboard. */
export function createClient(base, app, defaultHeaders = {}) {
  const state = { cookie: null, csrf: null, info: null };
  const client = {
    state,
    async raw(method, path, { body, headers = {}, auth = true, rawBody } = {}) {
      const h = { ...defaultHeaders, ...headers };
      if (body !== undefined || rawBody !== undefined) h['content-type'] ??= 'application/json';
      if (auth && state.cookie) h.cookie = state.cookie;
      if (auth && state.csrf && method !== 'GET') h['x-csrf-token'] ??= state.csrf;
      const res = await fetch(`${base}${path}`, { method, headers: h, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined) });
      const setCookie = res.headers.get('set-cookie');
      if (setCookie && !/Max-Age=0/.test(setCookie)) state.cookie = setCookie.split(';')[0];
      const text = await res.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
      if (json?.csrfToken) { state.csrf = json.csrfToken; state.info = json; }
      return { status: res.status, headers: res.headers, json, text };
    },
    get: (p, o) => client.raw('GET', `/api/v1${p}`, o),
    post: (p, body, o) => client.raw('POST', `/api/v1${p}`, { body: body ?? {}, ...o }),
    patch: (p, body, o) => client.raw('PATCH', `/api/v1${p}`, { body, ...o }),
    put: (p, body, o) => client.raw('PUT', `/api/v1${p}`, { body, ...o }),
    delete: (p, o) => client.raw('DELETE', `/api/v1${p}`, o),
    del: (p, o) => client.raw('DELETE', `/api/v1${p}`, o),

    async register(email, name = 'Test User', password = PASSWORD) {
      const r = await client.post('/auth/register', { email, name, password }, { auth: false });
      if (r.status !== 201) throw new Error(`register failed: ${r.status} ${r.text}`);
      return r;
    },
    async login(email, password = PASSWORD) {
      const r = await client.post('/auth/login', { email, password }, { auth: false });
      return r;
    },
    async refresh() { const r = await client.get('/session'); return r.json; },

    /** Enable two-step verification and return the secret and recovery codes. */
    async enableMfa() {
      const start = await client.post('/auth/mfa/enroll/start');
      const secret = start.json.secret;
      const confirm = await client.post('/auth/mfa/enroll/confirm', { code: totp(secret, app.core.clock.nowMs()) });
      if (confirm.status !== 200) throw new Error(`mfa confirm failed: ${confirm.status} ${confirm.text}`);
      await client.refresh();
      return { secret, recoveryCodes: confirm.json.recoveryCodes };
    },
  };
  return client;
}

/** Create a workspace owner: registers, creates a workspace and optionally enables MFA. */
export async function createOwner(t, email, { workspace = 'Acme Store', mfa = false } = {}) {
  const c = t.client();
  await c.register(email, email.split('@')[0]);
  const created = await c.post('/businesses', { name: workspace });
  if (created.status !== 201) throw new Error(`workspace failed: ${created.status} ${created.text}`);
  let mfaInfo = null;
  if (mfa) mfaInfo = await c.enableMfa();
  await c.refresh();
  return { client: c, businessId: created.json.business.id, mfa: mfaInfo };
}

export const nextStep = (t) => t.clock.advance(30_000);
export { totp };
