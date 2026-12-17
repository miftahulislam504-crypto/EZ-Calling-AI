import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_CONTACT_POLICY, DEFAULT_GREETING, DEFAULT_ROUTING_POLICY } from '../../packages/contracts/src/index.mjs';
import { phoneFor, setupVoice, startVoiceApp } from '../helpers/voice-fixtures.mjs';

// The owner's decisions of 2026-11-30 (docs/phase-4/decisions.md): a test for each, so none can be undone by accident.

test('D-P4-01 each customer is called at most 4 times a day and 12 times a week', async () => {
  assert.equal(DEFAULT_CONTACT_POLICY.dailyCapPerCustomer, 4); assert.equal(DEFAULT_CONTACT_POLICY.weeklyCapPerCustomer, 12);
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const policy = (await v.owner.client.get(`/businesses/${v.businessId}/contact-policy`)).json.policy;
    assert.equal(policy.dailyCapPerCustomer, 4); assert.equal(policy.weeklyCapPerCustomer, 12);
  } finally { await t.close(); }
});

test('D-P4-01 the cap is enforced: the fifth call to one customer on one day is held back', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    await v.owner.client.patch(`/businesses/${v.businessId}/contact-policy`, { minGapMinutes: 1 });
    // a number that never answers is retried; every attempt counts toward the daily cap
    await v.owner.client.patch(`/businesses/${v.businessId}/campaigns/${v.campaign.id}`, { maxAttempts: 6, delayMinutes: 1 }).catch(() => null);
    for (let i = 0; i < 6; i += 1) await v.place(4, { customer: { name: 'No Answer', phone: phoneFor(4), language: 'bn' } });
    for (let i = 0; i < 12; i += 1) await v.advance(20);
    const attempts = t.app.core.db.table('call_attempts').count((a) => a.business_id === v.businessId && a.started_at);
    assert.equal(attempts, 4, `the daily cap lets exactly 4 attempts through, got ${attempts}`);
  } finally { await t.close(); }
});

test('D-P4-02 the callback after a failed transfer is due in 60 minutes', async () => {
  assert.equal(DEFAULT_ROUTING_POLICY.callbackDelayMinutes, 60);
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.get(`/businesses/${v.businessId}/routing-policy`)).json.policy.callbackDelayMinutes, 60);
  } finally { await t.close(); }
});

test('D-P4-03 calls open with "আসসালামু আলাইকুম"', async () => {
  assert.equal(DEFAULT_GREETING, 'আসসালামু আলাইকুম');
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    const campaign = (await v.owner.client.get(`/businesses/${v.businessId}/campaigns`)).json.items[0];
    assert.equal(campaign.greeting, 'আসসালামু আলাইকুম', 'a new campaign starts with the agreed greeting');
    await v.place(1); await v.advance(61);
    const said = JSON.stringify(t.app.core.db.table('call_events').find((e) => e.business_id === v.businessId).map((e) => e.response));
    assert.match(said, /আসসালামু আলাইকুম/u, 'the greeting is part of the first prompt');
    assert.doesNotMatch(said, /হ্যালো/u);
  } finally { await t.close(); }
});

test('D-P4-03 the migration moves campaigns that still hold the old default to the new greeting', () => {
  const sql = fs.readFileSync(new URL('../../prisma/migrations/0004_operations/migration.sql', import.meta.url), 'utf8');
  assert.match(sql, /UPDATE campaigns SET greeting = 'আসসালামু আলাইকুম' WHERE greeting = 'হ্যালো'/u);
});

test('D-P4-04 a customer who opted out is not called, not even to confirm an order', async () => {
  const t = await startVoiceApp();
  try {
    const v = await setupVoice(t);
    assert.equal((await v.owner.client.post(`/businesses/${v.businessId}/suppression`, { phone: phoneFor(1), reason: 'opt_out' })).status, 201);
    await v.place(1);
    await v.advance(61);
    assert.equal(t.app.core.db.table('call_attempts').count((a) => a.business_id === v.businessId), 0, 'no call was placed');
    assert.equal(v.calls()[0].finalOutcome, 'blocked'); assert.equal(v.calls()[0].holdReason, 'suppressed');
  } finally { await t.close(); }
});
