import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_CHANGELOG, BILL_UNIT_IDS, DEFAULT_PLANS, EMAIL_KINDS, ERROR_CODES, FEATURE_KEYS, LIMIT_KEYS, METERS, ONBOARDING_STEPS, ROLE_PERMISSIONS, PLATFORM_PERMISSIONS, roleHasPermission } from '../../packages/contracts/src/index.mjs';
import { VERSION } from '../../apps/api/src/common/version.mjs';

test('every default plan is complete and consistent', () => {
  assert.deepEqual(DEFAULT_PLANS.map((p) => p.key), ['trial', 'starter', 'growth', 'business', 'internal']);
  for (const p of DEFAULT_PLANS) {
    assert.deepEqual(Object.keys(p.included).sort(), [...BILL_UNIT_IDS].sort(), `${p.key} includes every unit`);
    assert.deepEqual(Object.keys(p.limits).sort(), Object.keys(LIMIT_KEYS).sort(), `${p.key} sets every limit`);
    assert.deepEqual(Object.keys(p.features).sort(), Object.keys(FEATURE_KEYS).sort(), `${p.key} sets every feature`);
    for (const unit of Object.keys(p.overageMinor)) assert.ok(BILL_UNIT_IDS.includes(unit), `${p.key}: unknown unit ${unit}`);
    assert.ok(Number.isInteger(p.priceMinor) && p.priceMinor >= 0);
  }
  const paid = DEFAULT_PLANS.filter((p) => p.priceMinor > 0);
  assert.deepEqual(paid.map((p) => p.key), ['starter', 'growth', 'business']);
  for (let i = 1; i < paid.length; i += 1) {
    assert.ok(paid[i].priceMinor > paid[i - 1].priceMinor, 'prices rise with the plan');
    assert.ok(paid[i].included.call_attempts > paid[i - 1].included.call_attempts && paid[i].limits.seats > paid[i - 1].limits.seats, 'allowances rise with the plan');
  }
  for (const p of paid) for (const [unit, included] of Object.entries(p.included)) if (included > 0) assert.ok(p.overageMinor[unit] > 0, `${p.key} sells extra ${unit}`);
  const trial = DEFAULT_PLANS[0]; assert.equal(trial.priceMinor, 0); assert.deepEqual(trial.overageMinor, {}, 'a trial cannot go over');
  const internal = DEFAULT_PLANS.at(-1); assert.ok(Object.values(internal.included).every((v) => v === null) && Object.values(internal.limits).every((v) => v === null) && Object.values(internal.features).every(Boolean));
});

test('every meter feeds a plan unit and every plan unit has a meter', () => {
  assert.deepEqual([...new Set(Object.values(METERS).map((m) => m.billUnit))].sort(), [...BILL_UNIT_IDS].sort());
  for (const m of Object.values(METERS)) assert.ok(m.divisor >= 1 && m.label);
});

test('onboarding steps are unique and the required ones are the gates the server enforces', () => {
  const ids = ONBOARDING_STEPS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ONBOARDING_STEPS.filter((s) => s.required).map((s) => s.id), ['workspace', 'profile', 'verification', 'plan', 'provider', 'caller_id']);
});

test('support and billing permissions are assigned to the intended roles', () => {
  assert.ok(roleHasPermission('business_owner', 'billing.manage') && !roleHasPermission('business_admin', 'billing.manage') && roleHasPermission('business_admin', 'billing.read'));
  for (const r of ['business_owner', 'business_admin', 'developer', 'campaign_manager']) assert.ok(roleHasPermission(r, 'support.manage'), r);
  assert.ok(roleHasPermission('supervisor', 'support.read') && !roleHasPermission('supervisor', 'support.manage'), 'a supervisor can follow requests but not open them');
  for (const r of ['agent', 'analyst']) assert.ok(!roleHasPermission(r, 'support.read'), r);
  for (const p of ['platform.billing.read', 'platform.billing.manage', 'platform.verifications.review', 'platform.support.manage', 'platform.status.manage']) assert.ok(PLATFORM_PERMISSIONS.includes(p), p);
  assert.ok(Object.keys(ROLE_PERMISSIONS).length >= 7);
});

test('the changelog is newest first and its latest entry is the running version', () => {
  const versions = API_CHANGELOG.map((e) => e.version);
  assert.equal(versions[0], VERSION);
  assert.deepEqual([...versions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })), versions);
  assert.ok(API_CHANGELOG.every((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.changes.length));
});

test('every email kind the code sends is declared, and every Phase 7 error code exists', () => {
  const used = new Set();
  const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.mjs')) for (const m of readFileSync(p, 'utf8').matchAll(/kind: '([a-z_]+)'[^\n]{0,80}\bsubject\b/g)) used.add(m[1]); } };
  walk('apps/api/src/modules');
  assert.ok(used.size >= 10, `found ${used.size}`);
  for (const k of used) assert.ok(EMAIL_KINDS.includes(k), `email kind ${k} is not declared`);
  for (const c of ['VERIFICATION_REQUIRED', 'PAYMENT_REQUIRED', 'PLAN_LIMIT_REACHED', 'FEATURE_NOT_IN_PLAN', 'SUBSCRIPTION_INACTIVE', 'TOKEN_INVALID', 'INVITATION_INVALID']) assert.ok(ERROR_CODES[c], c);
  assert.equal(ERROR_CODES.PAYMENT_REQUIRED.status, 402);
});
