import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { ConfigError, loadConfig } from '../../packages/config/src/index.mjs';

const goodProd = () => ({
  APP_ENV: 'production', PUBLIC_URL: 'https://voice.example.com', STORE_DRIVER: 'postgres', DATABASE_URL: 'postgres://u:p@db/app', QUEUE_DRIVER: 'bullmq', STORAGE_DRIVER: 's3',
  REDIS_URL: 'redis://redis:6379', APP_SECRET_KEY: randomBytes(32).toString('base64'), METRICS_TOKEN: 'a-long-random-token',
});

test('local defaults work without any environment and generate a temporary secret key', () => {
  const c = loadConfig({});
  assert.equal(c.appEnv, 'local');
  assert.equal(c.strict, false);
  assert.equal(c.secrets.ephemeral, true);
  assert.equal(c.secrets.key.length, 32);
  assert.equal(c.auth.registrationMode, 'bootstrap');
  assert.equal(c.auth.requireMfaForPrivileged, true);
  assert.equal(c.auth.cookieSecure, false);
  assert.deepEqual(c.allowedOrigins, ['http://localhost:3000', 'http://127.0.0.1:3000']);
  assert.throws(() => { c.appEnv = 'x'; }, TypeError); // frozen
});

test('production needs durable audio storage, the same way it needs a database and a queue', () => {
  assert.throws(() => loadConfig({ ...goodProd(), STORAGE_DRIVER: 'local' }), (e) => e.problems.some((p) => /STORAGE_DRIVER/.test(p)));
  assert.equal(loadConfig({ ...goodProd(), STORAGE_DRIVER: 'local', ALLOW_NON_DURABLE_STORE: 'true' }).storage.driver, 'local');
  assert.equal(loadConfig({ APP_ENV: 'test' }).storage.driver, 'memory');
});

test('a valid production configuration loads with secure defaults', () => {
  const c = loadConfig(goodProd());
  assert.equal(c.strict, true);
  assert.equal(c.auth.cookieSecure, true);
  assert.equal(c.auth.scryptN, 32768);
  assert.equal(c.secrets.ephemeral, false);
  assert.deepEqual(c.allowedOrigins, ['https://voice.example.com']); // no loopback origins in production
});

test('production refuses unsafe settings and reports every problem at once', () => {
  assert.throws(() => loadConfig({ APP_ENV: 'production' }), (e) => {
    assert.ok(e instanceof ConfigError);
    assert.ok(e.problems.length >= 4);
    assert.match(e.message, /APP_SECRET_KEY/);
    assert.match(e.message, /STORE_DRIVER must be postgres/);
    return true;
  });
  const cases = [
    [{ PUBLIC_URL: 'http://voice.example.com' }, /https/],
    [{ REQUIRE_MFA_FOR_PRIVILEGED: 'false' }, /REQUIRE_MFA_FOR_PRIVILEGED/],
    [{ COOKIE_SECURE: 'false' }, /COOKIE_SECURE/],
    [{ PASSWORD_SCRYPT_N: '4096' }, /PASSWORD_SCRYPT_N/],
    [{ APP_SECRET_KEY: 'short' }, /32 bytes/],
    [{ STORE_DRIVER: 'memory' }, /STORE_DRIVER/],
    [{ QUEUE_DRIVER: 'memory' }, /QUEUE_DRIVER/],
  ];
  for (const [override, pattern] of cases) assert.throws(() => loadConfig({ ...goodProd(), ...override }), pattern, JSON.stringify(override));
});

test('the non-durable escape hatch exists only as an explicit opt-in for dry runs', () => {
  const env = { ...goodProd(), STORE_DRIVER: 'file', QUEUE_DRIVER: 'memory', STORAGE_DRIVER: 'local', ALLOW_NON_DURABLE_STORE: 'true' };
  assert.equal(loadConfig(env).store.driver, 'file');
});

test('drivers need their connection settings and numeric settings are validated', () => {
  assert.throws(() => loadConfig({ STORE_DRIVER: 'postgres' }), /DATABASE_URL/);
  assert.throws(() => loadConfig({ QUEUE_DRIVER: 'bullmq' }), /REDIS_URL/);
  assert.throws(() => loadConfig({ API_PORT: 'abc' }), /API_PORT/);
  assert.throws(() => loadConfig({ SESSION_IDLE_MINUTES: '0' }), /SESSION_IDLE_MINUTES/);
  assert.throws(() => loadConfig({ APP_ENV: 'qa' }), /APP_ENV/);
  assert.throws(() => loadConfig({ REGISTRATION_MODE: 'anyone' }), /REGISTRATION_MODE/);
  assert.throws(() => loadConfig({ PASSWORD_SCRYPT_N: '3000' }), /power of two/);
});
