import test from 'node:test';
import assert from 'node:assert/strict';
import { PASSWORD, createOwner, startTestApp, totp } from '../helpers/test-app.mjs';

test('registration modes: bootstrap allows only the first account and makes it platform admin', async () => {
  const t = await startTestApp({ env: { REGISTRATION_MODE: 'bootstrap' } });
  try {
    const cfg = await t.client().get('/auth/config', { auth: false });
    assert.equal(cfg.json.registration, 'bootstrap');
    const first = t.client();
    const r = await first.register('first@example.com', 'First Admin');
    assert.equal(r.json.user.platformRole, 'super_admin');
    const second = await t.client().post('/auth/register', { email: 'second@example.com', name: 'Second', password: PASSWORD }, { auth: false });
    assert.equal(second.status, 403);
    assert.equal(second.json.error.code, 'REGISTRATION_CLOSED');
    assert.equal((await t.client().get('/auth/config', { auth: false })).json.registration, 'closed');
  } finally { await t.close(); }
});

test('registration mode closed refuses every sign-up', async () => {
  const t = await startTestApp({ env: { REGISTRATION_MODE: 'closed' } });
  try {
    const r = await t.client().post('/auth/register', { email: 'a@example.com', name: 'A', password: PASSWORD }, { auth: false });
    assert.equal(r.json.error.code, 'REGISTRATION_CLOSED');
  } finally { await t.close(); }
});

test('password policy rejects weak, short and personal passwords with field details', async () => {
  const t = await startTestApp();
  try {
    for (const password of ['short', 'password12345', 'jonathan-is-my-name-1']) {
      const r = await t.client().post('/auth/register', { email: 'jonathan@example.com', name: 'Jonathan Smith', password }, { auth: false });
      assert.equal(r.status, 422, password);
      assert.equal(r.json.error.code, 'VALIDATION_FAILED');
      assert.equal(r.json.error.details[0].path, 'password');
    }
  } finally { await t.close(); }
});

test('duplicate email is refused case-insensitively', async () => {
  const t = await startTestApp();
  try {
    await t.client().register('Dup@Example.com');
    const r = await t.client().post('/auth/register', { email: 'dup@example.COM', name: 'Dup', password: PASSWORD }, { auth: false });
    assert.equal(r.status, 409);
  } finally { await t.close(); }
});

test('session cookie is HttpOnly and SameSite, the token is stored only as a hash', async () => {
  const t = await startTestApp();
  try {
    const c = t.client();
    const r = await c.register('cookie@example.com');
    const cookie = r.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.doesNotMatch(cookie, /Secure/); // test environment is plain http
    const token = decodeURIComponent(cookie.split(';')[0].split('=')[1]);
    const rows = t.app.core.db.table('sessions').find();
    assert.equal(rows.length, 1);
    assert.notEqual(rows[0].token_hash, token);
    assert.equal(JSON.stringify(rows).includes(token), false);
  } finally { await t.close(); }
});

test('secure cookie settings apply when COOKIE_SECURE is on', async () => {
  const t = await startTestApp({ env: { COOKIE_SECURE: 'true' } });
  try {
    const r = await t.client().register('secure@example.com');
    const cookie = r.headers.get('set-cookie');
    assert.match(cookie, /^__Host-va_session=/);
    assert.match(cookie, /Secure/);
    assert.match(r.headers.get('strict-transport-security') ?? '', /max-age/);
  } finally { await t.close(); }
});

test('login failures are generic and identical for unknown accounts and wrong passwords', async () => {
  const t = await startTestApp();
  try {
    await t.client().register('real@example.com');
    const unknown = await t.client().login('nobody@example.com', 'some-other-password');
    const wrong = await t.client().login('real@example.com', 'some-other-password');
    assert.equal(unknown.status, 401);
    assert.deepEqual({ ...unknown.json.error, correlationId: 0 }, { ...wrong.json.error, correlationId: 0 });
    assert.equal(wrong.json.error.code, 'INVALID_CREDENTIALS');
  } finally { await t.close(); }
});

test('repeated failures lock the account, the lock expires, and success resets the counter', async () => {
  const t = await startTestApp({ env: { LOGIN_MAX_FAILURES: '3', LOGIN_LOCKOUT_MINUTES: '10' } });
  try {
    await t.client().register('lock@example.com');
    for (let i = 0; i < 3; i += 1) assert.equal((await t.client().login('lock@example.com', 'bad-password-here')).status, 401);
    const locked = await t.client().login('lock@example.com', PASSWORD);
    assert.equal(locked.status, 429);
    assert.equal(locked.json.error.code, 'LOGIN_LOCKED');
    assert.ok(Number(locked.headers.get('retry-after')) > 0);
    t.clock.advance(11 * 60_000);
    assert.equal((await t.client().login('lock@example.com', PASSWORD)).status, 200);
    // An unknown account locks the same way, so lockout does not reveal which emails exist.
    for (let i = 0; i < 3; i += 1) await t.client().login('ghost@example.com', 'bad-password-here');
    assert.equal((await t.client().login('ghost@example.com', PASSWORD)).json.error.code, 'LOGIN_LOCKED');
  } finally { await t.close(); }
});

test('two-step verification: enrol, challenge on login, replay is rejected, recovery code works once', async () => {
  const t = await startTestApp();
  try {
    const { client, mfa } = await createOwner(t, 'mfa@example.com', { mfa: true });
    assert.equal(client.state.info.mfa.enabled, true);
    assert.equal(mfa.recoveryCodes.length, 10);
    assert.equal(client.state.info.mfa.recoveryCodesRemaining, 10);

    const fresh = t.client();
    t.clock.advance(35_000);
    const step1 = await fresh.login('mfa@example.com');
    assert.equal(step1.json.status, 'mfa_required');
    assert.equal(step1.headers.get('set-cookie'), null); // no session before the second factor
    const bad = await fresh.post('/auth/mfa/verify', { challengeToken: step1.json.challengeToken, code: '000000' }, { auth: false });
    assert.equal(bad.json.error.code, 'INVALID_MFA_CODE');
    const code = totp(mfa.secret, t.clock.nowMs());
    const ok = await fresh.post('/auth/mfa/verify', { challengeToken: step1.json.challengeToken, code }, { auth: false });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.session.mfaVerified, true);

    // The same code cannot be replayed on another login within its window.
    const again = await t.client().login('mfa@example.com');
    const replay = await t.client().post('/auth/mfa/verify', { challengeToken: again.json.challengeToken, code }, { auth: false });
    assert.equal(replay.status, 401);

    // The challenge token is single use.
    const reuse = await t.client().post('/auth/mfa/verify', { challengeToken: step1.json.challengeToken, code: totp(mfa.secret, t.clock.nowMs() + 30_000) }, { auth: false });
    assert.equal(reuse.status, 401);

    const third = await t.client().login('mfa@example.com');
    const recovery = await t.client().post('/auth/mfa/verify', { challengeToken: third.json.challengeToken, recoveryCode: mfa.recoveryCodes[0] }, { auth: false });
    assert.equal(recovery.status, 200);
    const fourth = await t.client().login('mfa@example.com');
    const reused = await t.client().post('/auth/mfa/verify', { challengeToken: fourth.json.challengeToken, recoveryCode: mfa.recoveryCodes[0] }, { auth: false });
    assert.equal(reused.status, 401);
  } finally { await t.close(); }
});

test('an MFA challenge is limited to five wrong attempts and expires after five minutes', async () => {
  const t = await startTestApp();
  try {
    await createOwner(t, 'limit@example.com', { mfa: true });
    const step = await t.client().login('limit@example.com');
    for (let i = 0; i < 5; i += 1) await t.client().post('/auth/mfa/verify', { challengeToken: step.json.challengeToken, code: '111111' }, { auth: false });
    const dead = await t.client().post('/auth/mfa/verify', { challengeToken: step.json.challengeToken, code: '111111' }, { auth: false });
    assert.equal(dead.json.error.code, 'INVALID_MFA_CODE');
    const second = await t.client().login('limit@example.com');
    t.clock.advance(6 * 60_000);
    const late = await t.client().post('/auth/mfa/verify', { challengeToken: second.json.challengeToken, code: '123456' }, { auth: false });
    assert.equal(late.status, 401);
  } finally { await t.close(); }
});

test('TOTP secrets are stored sealed and never in plaintext', async () => {
  const t = await startTestApp();
  try {
    const { mfa } = await createOwner(t, 'sealed@example.com', { mfa: true });
    const dump = JSON.stringify(t.app.core.db.table('user_mfa').find());
    assert.equal(dump.includes(mfa.secret), false);
    assert.match(dump, /sb1\./);
    for (const code of mfa.recoveryCodes) assert.equal(dump.includes(code), false);
  } finally { await t.close(); }
});

test('sessions expire when idle and at the absolute lifetime', async () => {
  const t = await startTestApp({ env: { SESSION_IDLE_MINUTES: '30', SESSION_ABSOLUTE_HOURS: '2' } });
  try {
    const c = t.client();
    await c.register('expiry@example.com');
    t.clock.advance(20 * 60_000);
    assert.equal((await c.get('/session')).status, 200); // activity extends the idle window
    t.clock.advance(20 * 60_000);
    assert.equal((await c.get('/session')).status, 200);
    t.clock.advance(31 * 60_000);
    assert.equal((await c.get('/session')).status, 401); // idle timeout
    const d = t.client();
    await d.login('expiry@example.com');
    for (let i = 0; i < 5; i += 1) { t.clock.advance(25 * 60_000); await d.get('/session'); }
    t.clock.advance(25 * 60_000);
    assert.equal((await d.get('/session')).status, 401); // absolute lifetime
  } finally { await t.close(); }
});

test('device list shows sessions, one can be revoked, and logout ends the session', async () => {
  const t = await startTestApp();
  try {
    const a = t.client({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36' });
    await a.register('devices@example.com');
    const b = t.client({ 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Firefox/121.0' });
    await b.login('devices@example.com');
    const list = await a.get('/auth/sessions');
    assert.equal(list.json.items.length, 2);
    assert.deepEqual(list.json.items.map((s) => s.deviceLabel).sort(), ['Chrome on Windows', 'Firefox on macOS']);
    assert.equal(list.json.items.filter((s) => s.current).length, 1);
    const other = list.json.items.find((s) => !s.current);
    assert.equal((await a.del(`/auth/sessions/${other.id}`)).status, 200);
    assert.equal((await b.get('/session')).status, 401);
    assert.equal((await a.post('/auth/logout')).status, 200);
    assert.equal((await a.get('/session')).status, 401);
  } finally { await t.close(); }
});

test('a user cannot revoke or see another user\'s sessions', async () => {
  const t = await startTestApp();
  try {
    const a = t.client(); await a.register('a@example.com');
    const b = t.client(); await b.register('b@example.com');
    const bSession = (await b.get('/auth/sessions')).json.items[0];
    assert.equal((await a.del(`/auth/sessions/${bSession.id}`)).status, 404);
    assert.equal((await b.get('/session')).status, 200);
  } finally { await t.close(); }
});

test('changing the password signs out every other device and requires the current password', async () => {
  const t = await startTestApp();
  try {
    const a = t.client(); await a.register('pw@example.com');
    const b = t.client(); await b.login('pw@example.com');
    const wrong = await a.post('/auth/password/change', { currentPassword: 'not-my-password', newPassword: 'a-brand-new-passphrase' });
    assert.equal(wrong.status, 401);
    const ok = await a.post('/auth/password/change', { currentPassword: PASSWORD, newPassword: 'a-brand-new-passphrase' });
    assert.equal(ok.status, 200);
    assert.equal((await b.get('/session')).status, 401);
    assert.equal((await a.get('/session')).status, 200);
    assert.equal((await t.client().login('pw@example.com', PASSWORD)).status, 401);
    assert.equal((await t.client().login('pw@example.com', 'a-brand-new-passphrase')).status, 200);
  } finally { await t.close(); }
});

test('state-changing requests need the CSRF token and a trusted origin', async () => {
  const t = await startTestApp();
  try {
    const c = t.client();
    await c.register('csrf@example.com');
    const missing = await c.raw('POST', '/api/v1/auth/logout', { body: {}, headers: { 'x-csrf-token': 'nope' } });
    assert.equal(missing.status, 403);
    assert.equal(missing.json.error.code, 'CSRF_FAILED');
    const evil = await c.raw('POST', '/api/v1/auth/logout', { body: {}, headers: { origin: 'https://evil.example' } });
    assert.equal(evil.json.error.code, 'CSRF_FAILED');
    const crossSite = await c.raw('POST', '/api/v1/auth/logout', { body: {}, headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(crossSite.json.error.code, 'CSRF_FAILED');
    const loginCsrf = await t.client().raw('POST', '/api/v1/auth/login', { body: { email: 'csrf@example.com', password: PASSWORD }, headers: { origin: 'https://evil.example' } , auth: false });
    assert.equal(loginCsrf.json.error.code, 'CSRF_FAILED'); // login CSRF is blocked as well
    assert.equal((await c.get('/session')).status, 200); // reads are unaffected
  } finally { await t.close(); }
});

test('accounts created by an administrator must change the temporary password first', async () => {
  const t = await startTestApp({ env: { REQUIRE_MFA_FOR_PRIVILEGED: 'false' } });
  try {
    const admin = t.client(); await admin.register('root@example.com');
    const created = await admin.post('/admin/users', { email: 'temp@example.com', name: 'Temp User', password: 'initial-passphrase-77' });
    assert.equal(created.status, 201);
    const u = t.client();
    const login = await u.login('temp@example.com', 'initial-passphrase-77');
    assert.equal(login.json.user.mustChangePassword, true);
    assert.equal((await u.get('/businesses')).json.error.code, 'PASSWORD_CHANGE_REQUIRED');
    assert.equal((await u.get('/session')).status, 200);
    assert.equal((await u.post('/auth/password/change', { currentPassword: 'initial-passphrase-77', newPassword: 'my-own-new-passphrase' })).status, 200);
    assert.equal((await u.get('/businesses')).status, 200);
  } finally { await t.close(); }
});

test('disabling an account ends its sessions and blocks sign-in', async () => {
  const t = await startTestApp({ env: { REQUIRE_MFA_FOR_PRIVILEGED: 'false' } });
  try {
    const admin = t.client(); await admin.register('root@example.com');
    const victim = t.client(); const reg = await victim.register('victim@example.com');
    const disabled = await admin.post(`/admin/users/${reg.json.user.id}/disable`);
    assert.equal(disabled.status, 200);
    assert.equal((await victim.get('/session')).status, 401);
    assert.equal((await t.client().login('victim@example.com')).status, 401);
    assert.equal((await admin.post(`/admin/users/${(await admin.get('/users/me')).json.user.id}/disable`)).status, 409); // not yourself
    assert.equal((await admin.post(`/admin/users/${reg.json.user.id}/enable`)).status, 200);
    assert.equal((await t.client().login('victim@example.com')).status, 200);
  } finally { await t.close(); }
});
